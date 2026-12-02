# Data Flows

[← Home](./README.md) · Previous: [API Reference](./api-reference.md) · Next: [Configuration](./configuration.md)

End-to-end walkthroughs of every major workflow, using the actual function/file names involved. See [Core Components](./core-components.md) for what each piece does internally.

## Request lifecycle (every endpoint)

```text
Client request (Authorization: Bearer <JWT>)
→ CORS / body-parser / cookie-parser              (server/expressServer.js)
→ OpenApiValidator                                  (validates params/body against openapi.yaml; attaches request.openapi)
→ addJWTHandler                                      (server/utils/jwtAuth.js; verifies JWT + scope, or short-circuits for public routes)
→ openapiRouter()                                     (resolves controller+service by x-openapi-router-* + operationId)
→ Controller.handleRequest                             (collects params, calls Service method)
→ Service.<operationId>                                  (business logic; resolves {code, payload})
→ Controller.sendResponse / sendError                      (JSON, binary .xlsx, or raw text)
```

## Auth flow

```mermaid
flowchart TD
    A[Request arrives] --> A1{request.openapi.schema set?}
    A1 -->|no, not an API operation| A2[next() - ends at the 404 handler]
    A1 -->|yes| B{bearerAuth entry in the operation security,\nor else in the top-level security?}
    B -->|no| C[401 'Endpoint has no security definition']
    B -->|yes| D[required_scopes = bearerAuth list]
    D --> E{required_scopes.length == 0?}
    E -->|yes, e.g. /health| F[next() - no token check at all]
    E -->|no| G{Authorization header present\nand starts with 'bearer '?}
    G -->|no| H[401 'JWT token was not provided']
    G -->|yes| I[jwt.verify key, PUBLIC_PEM, RS256]
    I -->|throws| J[401 'Invalid JWT token']
    I -->|ok, decoded.scopes| K{intersection of required_scopes\nand decoded scope names non-empty?\nmissing scopes claim = no scopes}
    K -->|yes| L[next() - proceed to openapiRouter]
    K -->|no| M[403 'user does not have the permission']
```

Implemented entirely in `addJWTHandler` (`server/utils/jwtAuth.js`). See [Security](./security.md) for the caveats (empty `PUBLIC_PEM` default, no origin restriction, etc.).

## Procedure/Execution PDF report

```mermaid
sequenceDiagram
    participant Client
    participant PDFController
    participant PDFService
    participant ProcExport as proc_export.js
    participant CoreAPI as Ingenium Core API
    participant Queue as report_queue (BullMQ/Redis)
    participant Worker as process_pdf.js
    participant FileServer as File/Object store
    participant SMTP

    Client->>PDFController: GET /pdf/procedures/{id}/versions/{v}
    PDFController->>PDFService: pdf_procedure_get(params)
    PDFService->>PDFService: report_id = uuidv4()
    PDFService-->>Client: 202 { report_id, message }
    Note over PDFService: rest happens in setImmediate, off the request path
    PDFService->>Queue: getJobCounts / getActiveCount / getWaitingCount
    PDFService->>ProcExport: procedure_html(server, core_api_url, id, version, options, auth)
    ProcExport->>CoreAPI: GET procedures/{id}, /versions, /versions/{v}/elements
    CoreAPI-->>ProcExport: procedure/version/elements JSON
    ProcExport->>ProcExport: get_view_elements() + mustache.render(procedure.mustache)
    ProcExport-->>PDFService: { html_content, procedure_info, procedure_version }
    PDFService->>Queue: add('pdf_report', { report_type: 'PROCEDURE', ...html_data }, { jobId: report_id })
    PDFService->>SMTP: send "report started" email
    Note over Worker: picked up asynchronously by a sandboxed BullMQ worker
    Queue->>Worker: process_report.js dispatches to process_pdf.js
    Worker->>ProcExport: procedure_pdf(id, version, procedure_html_data)
    ProcExport->>ProcExport: to_pdf() - Puppeteer renders HTML to PDF buffer
    Worker->>FileServer: signed PUT reports/<date>/<uuid>/<id>_v<v>.pdf
    Worker->>SMTP: send "report ready" email with download link
```

The execution-PDF flow is identical except `PDFService.pdf_execution_get` calls `execution_html`/`execution_pdf` instead, and `execution_html` additionally resolves referenced procedure-version statuses and fetches telemetry `series.json` data for in-PDF charts (see [Core Components](./core-components.md#report-rendering-engine-proc_exportjs)).

**Failure paths:**
- If `procedure_html`/`execution_html` throws (e.g. Core API error), the job is **never queued** — `PDFService` logs the error and sends a `pdf_error` email directly. No BullMQ job exists for this failure.
- If the "started" email fails to send, it's logged as a warning; the job has already been queued and still runs.
- If PDF rendering, upload, or the completion email fails inside the worker, the worker sends a `pdf_error` email — *unless* `funcs.was_aborted(job)` detects the job was killed via `DELETE /report_queue/{job_id}`, in which case no error email is sent at all.

## Difference report

```text
Client → GET /difference_report?base_type&base_id&base_version&target_type&target_id&target_version
  → DifferenceReportController → DifferenceReportService.get_difference_report
    → validate: base_version required if base_type=PROCEDURE; target_version required if target_type=PROCEDURE
    → report_id = uuidv4(); respond 202 immediately
    → (setImmediate, async):
        target_html = procedure_html(...) or execution_html(...)   [depending on target_type]
        base_html   = procedure_html(...) or execution_html(...)   [depending on base_type]
        report_queue.add('diff_report', { report_type: 'DIFF', base_html, target_html, ... })
        send "diffing started" email
  → (worker, async, later):
      process_report.js → process_diff.js
        html_diff = htmldiff(base_html, target_html)   [htmldiff.js]
        pdf_buffer = proc_export.to_pdf(html_diff, "Difference Report" header)
        upload signed PUT to file server as <base_id>[_<v>]_vs_<target_id>[_<v>].pdf
        send "diffing report ready" email with download link
```

Same abort-suppression behavior as the PDF flow (`funcs.was_aborted`).

## Excel export (executions list / search results)

Both are fully synchronous — no queue, no email, no Puppeteer:

```text
Client → GET /executions?format=EXCEL&<filters>          (or POST /search_report with queryBuilderParams)
  → ExecutionController/SearchController → Service.get_executions / get_search_report
    → axios GET/POST to Core API ("executions") or Search API ("search", paginated by limit/offset)
    → build an exceljs Workbook + Table from the results (executions/excel_export.js or search_report/excel_export.js)
    → workbook.xlsx.writeBuffer()
    → resolve Service.successResponse({ _excel_buffer, fileName })
  → Controller.sendResponse detects _excel_buffer and streams it as an .xlsx attachment
  ← 200, Content-Type: application/vnd.openxmlformats-officedocument.spreedsheetml.sheet
```

## Report queue abort

```text
Client → DELETE /report_queue/{job_id}
  → ReportQueueController → ReportQueueService.kill_job({ job_id, authorization_header })
    → report_queue.getJob(job_id)  → 404 if not found
    → claims = funcs.parse_claims(authorization_header)
    → 403 unless the caller has the 'admin' scope or claims.username === job.data.user_name (non-empty)
    → prior_state = job.getState()
    → if prior_state === 'active': job.moveToFailed(new Error('Killed by user'), job.token || '0', false)  [best-effort]
    → job.remove()  [best-effort]
    → 200 { id, prior_state, message }
```

Meanwhile, if a worker is mid-processing that same job, its own `catch` block will see `was_aborted(job) === true` (state is now `'failed'` or `'unknown'`) and suppress its error email — but any native work already in flight (e.g. an active Puppeteer render) is **not** forcibly terminated; it simply finishes and its result is discarded. This is stated directly in code comments in `server/services/ReportQueueService.js` and `server/funcs.js`.

## File/object storage upload

Both `process_pdf.js` and `process_diff.js` upload through the shared `services/fileserver/file_server_client.js` helper (`upload_file`), which applies the following pattern:

```text
objectKey = reports/<YYYY-MM-DD>/<random uuid>/<filename>.pdf
stringToSign = "PUT\n\napplication/pdf\n<HTTP date>\n/<MEDIA_BUCKET>/<objectKey>"
signature = HMAC-SHA1(FILE_SERVER_SECRET_KEY, stringToSign) → base64
Authorization header = "AWS <FILE_SERVER_ACCESS_KEY>:<signature>"
PUT {FILE_SERVER_API_HOST}/{MEDIA_BUCKET}/{objectKey}   (with the above headers, Expect: 100-continue)
publicUrl = new URL('file_server/<MEDIA_BUCKET>/reports/.../<filename>', ING_SERVER).href
```

This is a hand-written AWS Signature Version 2 style signer (not the AWS SDK), documented in `file_server_client.js` as targeting a MinIO-compatible endpoint. The **upload target** (`FILE_SERVER_API_HOST`) and the **public download URL** (`ING_SERVER` + `/file_server/...`) are different hosts/paths — the Ingenium web application is presumed to proxy `/file_server/*` to the object store, though this repository does not implement or configure that proxy itself.

The same client also exposes `list_objects` (S3 `ListObjectsV2`, paginated) and `delete_object` (signed `DELETE`), used only by the retention cleanup below.

## Generated PDF retention cleanup

Reports are downloaded once and regenerated on demand, so stored PDFs are expired rather than kept indefinitely:

```text
PDFService / DifferenceReportService
    → trigger_cleanup()            [fire-and-forget, immediately before report_queue.add]
    → cleanup_old_pdfs()
        → skip if PDF_CLEANUP_ENABLED is false
        → skip if a pass is in flight, or ran < 24h ago (in-memory timestamp)
        → list_objects(MEDIA_BUCKET, 'reports/', token)   [paged until not truncated]
        → for each key matching reports/<YYYY-MM-DD>/<uuid>/<filename>.pdf
              age from LastModified (fallback: the date folder in the key)
              if age > PDF_RETENTION_DAYS → delete_object(...)
        → log summary { scanned, deleted, skipped, errors }
```

Keys that don't match the generated-report shape are counted as `skipped` and never deleted, which keeps procedure/as-run attachments (stored outside the `reports/` prefix) out of scope. `cleanup_old_pdfs` never throws — listing/delete failures are logged and counted so report submission is unaffected.

Continue to [Configuration](./configuration.md) for every environment variable referenced above, or [Security](./security.md) for the auth/secrets details.
