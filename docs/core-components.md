# Core Components

[← Home](./README.md) · Previous: [Architecture](./architecture.md) · Next: [API Reference](./api-reference.md)

Each section below covers one subsystem: purpose, key files, public interface, inputs/outputs, dependencies, and implementation details worth knowing before you change it.

## Express & Routing Layer

**Files:** `server/index.js`, `server/expressServer.js`, `server/utils/jwtAuth.js`, `server/utils/openapiRouter.js`

`server/index.js` is intentionally tiny: it builds `ExpressServer(config.URL_PORT, config.OPENAPI_YAML)`, calls `.launch()`, and then logs whether generated-PDF cleanup is enabled (`config.PDF_CLEANUP_ENABLED`) and, if so, its retention window (`config.PDF_RETENTION_DAYS`) — a startup-visibility log only; it does not itself trigger a cleanup pass (see [PDF Retention Cleanup](#pdf-retention-cleanup) below). `ExpressServer` (`server/expressServer.js`) does everything else:

- `setupMiddleware()` (called from the constructor) installs, in order: `cors()` (no origin restriction — see [Security](./security.md)), `body-parser`/`express.json`/`express.urlencoded`, `cookie-parser`, a static `/spec` route serving `server/api/`, `swagger-ui-express` at `/api-docs`, a middleware that force-copies `req.headers` onto the request as an *own* enumerable property (documented in-line as a Node ≥19 compatibility fix for `express-openapi-validator`'s `Object.assign` shallow copy), `OpenApiValidator.install(app)`, `addJWTHandler(this.schema)`, and finally `openapiRouter()`. There are no other routes: the former `/`, `/hello`, `/login-redirect` and `/oauth2-redirect.html` test routes were removed.
- `addJWTHandler(apiSpec)` (`server/utils/jwtAuth.js`) builds the auth middleware from the loaded contract — see [Security](./security.md) for the full authorization walkthrough.
- `addErrorHandler()` is **not** called in the constructor; it's called from `launch()`, right before `app.listen(...)`. It adds a catch-all 404 for unmatched paths and a generic Express error-handling middleware that maps common status codes to friendly text via `getHttpErrorMessage` (`server/utils/errorMessages.js`) and logs at `error` level.
- `launch()`/`close()` wrap `app.listen`/`server.close` in promises for `index.js` to await.

`server/utils/openapiRouter.js` exports a single middleware factory. For any request that has an `openapi.schema` (i.e., matched a path in `openapi.yaml`), it reads three OpenAPI extension fields off the schema — `x-openapi-router-controller`, `x-openapi-router-service`, `operationId` — looks up the controller class in `require('../controllers')` and the service module in `require('../services')` **by string key**, instantiates `new Controller(Service)`, and invokes `controller[operationId](request, response, next)`. If the controller name doesn't resolve, or the operation throws, it builds an error object and calls `next(JSON.stringify({ code, error }))`, which Express treats as an error and forwards to the error-handling middleware installed by `addErrorHandler()`.

Requests that don't match any path in `openapi.yaml` fall through `addJWTHandler` and this middleware untouched (`next()` with no argument) and end at the 404 handler.

## Controllers

**Files:** `server/controllers/*.js`

Every resource controller (`PDFController`, `DifferenceReportController`, `ExecutionController`, `SearchController`, `ReportQueueController`, `HealthController`) follows the same shape:

```js
class PDFController {
  constructor(Service) { this.service = Service; }
  async pdf_execution_get(request, response) {
    request.setTimeout(config.REPORT_TIMEOUT);
    await Controller.handleRequest(request, response, this.service.pdf_execution_get);
  }
}
```

All of them delegate the actual work to the shared static class `Controller` (`server/controllers/Controller.js`):

- `collectFiles(request)` — for multipart/form-data or single-file request bodies, maps `request.files` onto `request.body` per the OpenAPI schema's binary-format properties. (No current endpoint uses file upload, but the generated scaffolding supports it.)
- `collectRequestParams(request)` — builds the params object passed to the service: `body` (if the operation has a `requestBody`), then one key per declared `path`/`query` parameter, pulled from `request.openapi.pathParams` / `request.query` respectively.
- `handleRequest(request, response, serviceOperation)` — the common per-request flow: collects params, reads the `Authorization`/`authorization` header, adds it to the params as `authorization_header`, calls `serviceOperation(params)`, logs at `debug` with the resolved username (via `funcs.parse_username`) and `operationId`, then hands the result to `sendResponse`. On a thrown/rejected error, calls `sendError` instead.
- `sendResponse(response, payload)` — sets the status from `payload.code` (default 200); if the payload object has an `_excel_buffer` property, streams it back as an `application/vnd.openxmlformats-officedocument.spreedsheetml.sheet` attachment with `Content-Disposition`/`Content-Length` set from the buffer; otherwise sends the payload as JSON (or, for non-object payloads, ends the response with the raw value).
- `sendError(response, error)` — sets the status from `error.code` (default 500); if `error.error` is an object, sends it as-is; otherwise builds `{ message, details }` from `error.error || error.message` and `error.stack`.

`PDFController`, `DifferenceReportController`, `ExecutionController`, and `SearchController` each call `request.setTimeout(config.REPORT_TIMEOUT)` before delegating — these are exactly the report-generation-adjacent endpoints where the caller expects the server to spend nontrivial time before responding (relevant even for the async endpoints, e.g. the request-time HTML render inside `PDFService`).

## Services base pattern

**File:** `server/services/Service.js`

Every business-logic service returns its result through two static helpers:

```js
Service.successResponse(payload, code = 200)         // => { payload, code }
Service.rejectResponse(message, error, code = 500)    // => { payload: { message, details }, code }
```

`rejectResponse` normalizes `error` into a `details` array: the error's own message (or `error.toString()`), followed by each line of `error.stack` if present. Services never throw past this boundary — every static service method is written to always resolve (not reject) with one of these two envelopes, which is what lets `Controller.handleRequest`'s single `try`/`catch` stay simple.

## Report Rendering Engine (`proc_export.js`)

**File:** `server/services/pdf/proc_export.js` (~1,800 lines) · **Template:** `server/services/pdf/procedure.mustache` · **Styles:** `server/services/pdf/css/*.css`

This module has two responsibilities that are deliberately split across two call sites (request time vs. worker time — see [Architecture → HTML rendered at request time](./architecture.md#key-architectural-decision-html-is-rendered-at-request-time-pdf-at-worker-time)):

### 1. Data fetch + HTML render (`procedure_html`, `execution_html`)

```js
module.exports.procedure_html = async function procedure_html(ingenium_server, core_api_url, procedure_id, version, options, authorization_header)
module.exports.execution_html = async function execution_html(ingenium_server, core_api_url, execution_id, options, authorization_header)
```

- `procedure_html` calls the Core API for `GET procedures/{id}`, `GET procedures/{id}/versions`, and `GET procedures/{id}/versions/{version}/elements?limit=100000`, all with the caller's `Authorization` header forwarded verbatim. It builds a `tag_id → name` map, removes the "working" version (`version === 0`) from the returned versions list, transforms the raw element tree via `get_view_elements('PROCEDURE', ...)`, and renders `procedure.mustache` with `mustache.render`. Returns `{ html_content, procedure_info, procedure_version }` — the extra metadata is reused later by `procedure_pdf` to build the PDF header without re-fetching.
- `execution_html` calls `GET executions/{id}` and `GET executions/{id}/elements`; for every imported `PROCEDURE_SECTION` element it resolves the referenced procedure version's status (`GET procedures/{procedure_id}/versions/{version}`, memoized per version within the call). It computes execution duration (`time_diff`), conditionally sanitizes/embeds activity-report and data-review comments per the `options` flags, maps raw status codes to human labels (`change_as_run_status`), builds the tag map from `execution_user_input.tag_selections`, transforms elements via `get_view_elements('EXECUTION', ...)`, and — uniquely for executions — calls `adv_fetch_series_data(view_elems)` to pull referenced telemetry `series.json` documents (bounded to 2 concurrent HTTP fetches) before rendering the same `procedure.mustache` template. Returns the HTML string only (no extra metadata needed for the execution PDF header).
- `get_view_elements(mode, elements, tag_id_name_map, options)` is the shared transformer: it flattens elements plus their `run_records` (reruns; 1-based `prev_run` index) into one list, computes nesting `depth` from `parent_id` chains (capped at 20 to avoid infinite loops on malformed data), classifies each element (`SECTION`, `STEP`, `PROCEDURE_SECTION`), filters/annotates `conversations` (comment threads) according to the `comment`/`activity_report_comment`/`data_review_comment` options, flags `hazardous`/`hazard`-tagged elements, and builds the full per-element view model consumed by the Mustache template (verification expressions, EHA value formatting, "advanced" layout fields, table rows, etc., via the `adv_*`/`get_*` helper functions in the same file).
- Numerous small formatting helpers live alongside these: `time_diff`, `to_utc_doy`, `capitalize_first_chars`, `to_human_name`, `get_verification_expression`, `get_eha_display_value`, `get_range_expression`, `sanitize_html_str` (fixes a Froala-editor `calc(0%)` CSS value that Chromium can't parse), `update_image_src` (rewrites absolute `ING_SERVER`-prefixed `/file_server/` image URLs to relative paths so they resolve regardless of which host is rendering the PDF).

### 2. PDF rendering (`to_pdf`, `procedure_pdf`, `execution_pdf`)

```js
module.exports.to_pdf = async function to_pdf(html_content, pdf_header)
module.exports.procedure_pdf = async function procedure_pdf(procedure_id, version, procedure_html_data)
module.exports.execution_pdf = async function execution_pdf(execution_id, execution_html_data)
```

`to_pdf` is the shared Puppeteer pipeline used for procedure, execution, **and** diff reports:

1. Builds the final header/footer HTML from `config.PDF_CUSTOM_HEADER`/`PDF_CUSTOM_FOOTER` (prepended above / replacing the default ITAR export-control footer text — see [Configuration](./configuration.md)) plus the caller-supplied `pdf_header`.
2. Launches headless Chromium with `--no-sandbox --disable-setuid-sandbox --single-process --no-zygote` (needed to run Chromium as a non-root, containerized process — see the Dockerfile) and `dumpio: config.BROWSER_DEBUG`.
3. `page.setContent(html_content, { waitUntil: 'networkidle2', timeout: config.HTML_TIMEOUT })`, then injects `froala_style.css` and `ingenium_report.css`.
4. Computes `document.body.scrollHeight` and sets the viewport height to that value (capped at 16000px) so any telemetry chart containers render fully before the PDF snapshot.
5. If the bundled `echarts` build exists under `node_modules/echarts/dist/echarts.min.js`, injects it and runs an in-page script that reads `[data-series-chart]` containers + matching `<script data-for="...">` JSON payloads (populated by `adv_fetch_series_data`), builds ECharts line-chart configs (supporting UTC-DOY and SCLK time encodings, plus vertical "event" mark-lines), and waits 5 seconds for charts to render.
6. Calls `page.pdf({ format: 'Letter', margin: {...}, displayHeaderFooter: true, headerTemplate, footerTemplate })`.
7. Always closes the browser and kills the Chromium process (in a `finally` block) — see the in-line comment referencing [puppeteer/puppeteer#1825](https://github.com/puppeteer/puppeteer/issues/1825).

`procedure_pdf`/`execution_pdf` just build the per-document header string (procedure id/version/date/institutional-id "PBAT" info, or "As Run ID: ...") from the metadata already fetched by `procedure_html`/`execution_html`, then call `to_pdf`.

## HTML Diff Engine

**File:** `server/services/htmldiff/htmldiff.js`

A self-contained, UMD-wrapped module (its own header comment describes it as adapted from the `htmldiff.js` library) exporting a single function `htmldiff(before, after, className?)`. Algorithm, per its own documentation comment:

1. Tokenize both HTML strings (`htmlToTokens`).
2. Find the longest common matching block of tokens, then recursively find matching blocks before/after it (`findMatchingBlocks`/`findMatch`).
3. Turn matching blocks into insert/delete/replace operations (`calculateOperations`).
4. Render the operations, wrapping changed spans in `<ins>`/`<del>` tags (`renderOperations`).

Used exclusively by `server/services/workers/process_diff.js` as `diff(base_html, target_html)`. **Explicitly excluded** from the Jest coverage run (`jest.config.js` comment: "warrants its own dedicated test suite rather than being folded into this migration").

## Report Queue & Workers

**Files:** `server/services/queue/report_queue.js`, `server/services/queue/process_report.js`, `server/services/workers/process_pdf.js`, `server/services/workers/process_diff.js`

- `report_queue.js` creates one `bullmq.Queue('report_queue', { connection: { host: REDIS_HOST, port: REDIS_PORT } })`, immediately calls `init_queue()` on module load (a `require`-time side effect — this module is explicitly excluded from unit-test coverage because it connects to Redis on import), which resets all queue state (see [Architecture](./architecture.md#key-architectural-decision-queue-is-wiped-on-boot)), attaches logging listeners for `error`/`waiting`/`active`/`stalled`/`completed`/`failed` events, and starts `config.NUM_WORKERS` sandboxed `bullmq.Worker`s pointed at `process_report.js`. A worker `error` handler specifically downgrades `"Missing lock for job"` errors to an `info` log — the expected race when `kill_job` removes an active job out from under its worker.
- `process_report.js` is the sandboxed processor entry point: it reads `job.data.report_type` and `require`s + calls `process_diff` (for `'DIFF'`) or `process_pdf` (for `'PROCEDURE'`/`'EXECUTION'`), or throws for anything else.
- `process_pdf.js` reads the pre-rendered `procedure_html_data`/`execution_html_data` out of `job.data`, calls `proc_export.procedure_pdf`/`execution_pdf` to get a PDF `Buffer`, uploads it to the file/object store via the shared `services/fileserver/file_server_client.js` (`upload_file` → `upload_to_file_server`; see [Data Flows](./data-flows.md)), and emails the requester a download link. Any failure at any stage is caught once, at which point `funcs.was_aborted(job)` decides whether to suppress the error email (job was killed by the user) or send one via `report_emails.pdf_error`.
- `process_diff.js` is structurally identical but calls `htmldiff(base_html, target_html)` first, then reuses `proc_export.to_pdf(html_diff, pdf_header)` (not `procedure_pdf`/`execution_pdf`, since a diff has no single procedure/execution identity) with a "Difference Report" header, then uploads/emails the same way through the same `file_server_client.js` helper.

Both workers now share the same object-storage signing/upload logic through `file_server_client.js` (see below) rather than implementing it independently.

## File Server Client

**File:** `server/services/fileserver/file_server_client.js`

A hand-written AWS Signature Version 2 style client targeting a MinIO-compatible endpoint (`config.FILE_SERVER_API_HOST`), shared by both workers and by the PDF retention cleanup below:

- `build_auth_headers(method, resource, contentType)` — signs `"${method}\n\n${contentType}\n${date}\n${resource}"` with HMAC-SHA1 (`config.FILE_SERVER_SECRET_KEY`), producing a base64 signature sent as `Authorization: AWS <FILE_SERVER_ACCESS_KEY>:<signature>`.
- `upload_file(bucket, filename, buffer, uploadType)` — builds the `reports/<YYYY-MM-DD>/<uuid>/<filename>` object key and the public `ING_SERVER`-based download URL, then calls `upload_to_file_server` (signed `PUT`, `Expect: 100-continue`); errors are mapped to friendly text via `getUploadErrorMessage` (`utils/errorMessages.js`) and rethrown.
- `list_objects(bucket, prefix, continuation_token)` — signed `GET` against the bucket root with S3 `list-type=2` semantics; `parse_list_objects_xml` hand-parses the `ListObjectsV2` XML response (`<Contents>` entries, `NextContinuationToken`, `IsTruncated`) since no S3 SDK is used.
- `delete_object(bucket, objectKey)` — signed `DELETE`, with the object key percent-encoded per path segment (`encode_object_key`) to handle spaces/special characters.
- Exports `REPORTS_PREFIX = 'reports'`, the shared prefix under which every generated report PDF (procedure/execution/diff) is written — used by `cleanup_pdfs.js` to scope its scan.

## PDF Retention Cleanup

**File:** `server/services/cleanup/cleanup_pdfs.js`

Opportunistic (not scheduled) deletion of generated report PDFs older than `config.PDF_RETENTION_DAYS`, gated by `config.PDF_CLEANUP_ENABLED` (default disabled):

- `trigger_cleanup()` is called fire-and-forget by `PDFService` and `DifferenceReportService` immediately before `report_queue.add(...)`; it never throws and never delays report submission.
- `cleanup_old_pdfs()` short-circuits if disabled, if a pass is already `cleanup_in_flight`, or if the last completed pass was less than 24h ago (`MIN_INTERVAL_MS`, tracked via an in-memory `last_cleanup_run_at` timestamp — reset on process restart, not persisted).
- Pages through `file_server_client.list_objects(MEDIA_BUCKET, 'reports/', token)`, and for each object: skips anything not matching `REPORT_KEY_PATTERN` (`reports/<YYYY-MM-DD>/<uuid>/<filename>.pdf`) or whose age can't be determined (`get_object_time_ms`, preferring `LastModified`, falling back to the date folder in the key), then deletes objects older than the retention cutoff via `file_server_client.delete_object`.
- Returns/logs a summary `{ ran, scanned, deleted, skipped, errors }`; individual delete failures are caught per-object so one bad key doesn't abort the whole pass.
- The `REPORT_KEY_PATTERN` guard is the safety net that keeps procedure/as-run attachments (stored outside the `reports/` prefix) out of scope even if list results are broader than expected.

## Excel Exporters

**Files:** `server/services/executions/excel_export.js`, `server/services/search_report/excel_export.js`

Both follow the same shape: fetch data over `axios` from an upstream API (Core API for executions, Search API for search — paginating with `limit`/`offset` until `offset >= total`), build an `exceljs.Workbook` with a single styled/filterable table (`getFilterList`/`getOptionsList` render the applied filters into a header cell), commit it, and return `workbook.xlsx.writeBuffer()`. Both are called synchronously from their respective `Service` — no queue involvement, because Excel generation doesn't need Puppeteer and is fast enough to happen inline.

## Email Templates

**File:** `server/services/email/report_emails.js`

Four pure functions — `diff_started`, `diff_error`, `pdf_started`, `pdf_error` — each returning `{ subject, html_body }`. They exist to keep wording consistent between the request-time "started" email (sent by `PDFService`/`DifferenceReportService`) and the worker-time "error"/"completion" email (sent by `process_pdf.js`/`process_diff.js`), which would otherwise duplicate copy across four call sites.

## Auth Middleware

**File:** `server/utils/jwtAuth.js`

See [Security](./security.md) for the full JWT/scopes walkthrough. The module exports `addJWTHandler(apiSpec)` (the middleware) and `scope_names(claims)` (scope names from decoded claims, accepting `{ scope }` objects or plain strings), which `ReportQueueService.kill_job` reuses for its admin-or-owner check.

## Shared Utilities (`funcs.js`)

**File:** `server/funcs.js`

- `parse_claims(authorization_header)` — splits the header on whitespace, `jwt.verify`s the token (RS256, `config.public_pem`), returns the decoded claims (`{}` when there is no header).
- `parse_username(authorization_header)` — the `username` claim from `parse_claims` (`''` when there is no header).
- `send_email(to_username, subject, html_body)` — sends via a module-level `nodemailer` transport configured from `SMTP_HOST`/`SMTP_HOST_PORT` (`tls.rejectUnauthorized: false`), addressed to `${to_username}@${config.EMAIL_DOMAIN}` (`EMAIL_DOMAIN` defaults to `SMTP_HOST` with a leading `smtp.` stripped). Logs the nodemailer result/errors but does not rethrow on failure inside itself (callers wrap it in their own `try`/`catch` where they need to react).
- `was_aborted(job)` — heuristic used by both workers: a BullMQ job's state is `'failed'` or `'unknown'` after `ReportQueueService.kill_job` has run `moveToFailed` + `remove` on it; if `job.getState()` throws, treats that as "aborted" too (the job is presumed gone). Documented in-line with the exact reasoning.
- `transform_axios_error(err)` — normalizes an axios error (typically from a Core/Search API call) into `{ message, details, error_type, error_source, http_code_at_source }`, preferring the upstream response body's own `message`/`details`/`error_type`/`error_source`/`http_code_at_source` fields when present.

## Logger

**File:** `server/logger.js`

A Winston logger with **non-default custom levels**: `critical=0, error=1, warning=2, info=3, debug=4, trace=5` (note: `warning`, not `warn`). Level threshold comes from `process.env.LOG_LEVEL` (lowercased; default `'debug'`). The custom `json_formatter` merges any metadata object passed as the 2nd log argument into a single JSON line alongside `timestamp`/`level`/`message` (arrays become an inspected `details` list; plain objects are merged in directly). Only a `Console` transport is configured — there is no file or remote log shipping in this repository.

## Error Message Utilities

**File:** `server/utils/errorMessages.js`

- `getHttpErrorMessage(statusCode, context)` — friendly text for standard HTTP codes (400–504), used by `expressServer.js`'s generic error handler.
- `getUploadErrorMessage(error, bufferSizeMB, uploadType)` — friendly text specifically for file-server upload failures (413, `ECONNREFUSED`, `ETIMEDOUT`/`ESOCKETTIMEDOUT`, `ENOTFOUND`, axios `maxBodyLength` exceeded), used by both workers' `upload_to_file_server`.

Continue to [API Reference](./api-reference.md) for the HTTP contract these components implement, or [Data Flows](./data-flows.md) to see them working together end-to-end.
