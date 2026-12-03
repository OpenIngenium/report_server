# API / Public Interfaces

[← Home](./README.md) · Previous: [Core Components](./core-components.md) · Next: [Data Flows](./data-flows.md)

The authoritative contract is `server/api/openapi.yaml`, served interactively at `/api-docs` (Swagger UI) and as raw YAML/JSON under `/spec` when the server is running. This page cross-references every operation to its controller/service implementation and calls out details the OpenAPI document itself doesn't state (response envelope shapes, side effects, auth nuances).

`servers[0].url` in the contract is `http://localhost:3003/api/v1` — every path below is relative to that base.

## Endpoint summary

| Method & Path | `operationId` | Controller → Service | Auth scope (`bearerAuth`) | Response |
| --- | --- | --- | --- | --- |
| `GET /pdf/procedures/{procedure_id}/versions/{version}` | `pdf_procedure_get` | `PDFController` → `PDFService.pdf_procedure_get` | `basic` | `202` `{ report_id, message }` |
| `GET /pdf/executions/{execution_id}` | `pdf_execution_get` | `PDFController` → `PDFService.pdf_execution_get` | `basic` | `202` `{ report_id, message }` |
| `GET /difference_report` | `get_difference_report` | `DifferenceReportController` → `DifferenceReportService.get_difference_report` | `basic` | `202` `{ report_id, message }` |
| `GET /executions` | `get_executions` | `ExecutionController` → `ExecutionService.get_executions` | `basic` | `200` binary `.xlsx` |
| `POST /search_report` | `get_search_report` | `SearchController` → `SearchService.get_search_report` | `basic` | `200` binary `.xlsx` |
| `GET /report_queue` | `list_jobs` | `ReportQueueController` → `ReportQueueService.list_jobs` | `basic` | `200` `{ jobs: [...] }` |
| `DELETE /report_queue/{job_id}` | `kill_job` | `ReportQueueController` → `ReportQueueService.kill_job` | `basic`, then admin or the job's owner (checked in the service) | `200` `{ id, prior_state, message }` |
| `GET /health` | `health_get` | `HealthController` → `HealthService.health_get` | **none** (`bearerAuth: []`) | `200` `{ status: 'OK' }` |

Every operation also documents a `default` response of `#/components/schemas/ErrorResponse` (`{ message: string, details: string[] }`) — this is what `Controller.sendError`/the global Express error handler actually produce.

## `GET /pdf/procedures/{procedure_id}/versions/{version}`

Request a procedure PDF report.

**Path params:** `procedure_id` (string, required), `version` (integer, required)
**Query params:** `toc_level` (integer, optional — `0` = all levels/default, `-1` = no TOC), `comment` (boolean, optional — include general comments, default `false`)

Implementation (`PDFService.pdf_procedure_get`, `server/services/PDFService.js`): generates a `report_id` (uuid v4) and returns `202` immediately; **asynchronously** (via `setImmediate`) fetches job-queue counts for the started-email, calls `procedure_html(...)` to fetch Core API data + render the report HTML, enqueues a `pdf_report` BullMQ job (`{ report_type: 'PROCEDURE', procedure_id, version, procedure_html_data, ... }`) with `jobId: report_id`, and emails the requester that generation has started. If HTML generation itself fails, no job is ever queued — only an error email is sent. See [Data Flows → Procedure/Execution PDF report](./data-flows.md#procedureexecution-pdf-report).

```bash
curl -H "Authorization: Bearer $TOKEN" \
  "http://localhost:3003/api/v1/pdf/procedures/PROC-123/versions/2?comment=true"
# => 202 {"report_id":"...","message":"Procedure PDF Report Request Accepted"}
```

## `GET /pdf/executions/{execution_id}`

Request an As-Run (execution) PDF report.

**Path params:** `execution_id` (string, required)
**Query params:** `toc_level` (integer, optional), `comment` (boolean, optional), `activity_report_comment` (boolean, optional), `data_review_comment` (boolean, optional), `all_steps` (boolean, optional — default `true` per the contract description, though the service itself coerces every omitted boolean flag to `false` via `flag ? true : false` — see note below)

Implementation: `PDFService.pdf_execution_get` mirrors `pdf_procedure_get`, calling `execution_html(...)` instead. `execution_html` additionally resolves each imported procedure section's source-version status and fetches referenced telemetry series data for chart rendering (see [Core Components](./core-components.md#report-rendering-engine-proc_exportjs)).

> **Note (observed vs. documented default):** the OpenAPI description for `all_steps` says "default is true," but `PDFService.pdf_execution_get` computes `all_steps: all_steps ? true : false` — if the query param is omitted (`undefined`), this evaluates to `false`, not `true`. The "default true" behavior described in the contract is not what the service code does when the parameter is absent. Documented here as an observed discrepancy, not a claim about intended behavior.

```bash
curl -H "Authorization: Bearer $TOKEN" \
  "http://localhost:3003/api/v1/pdf/executions/EXEC-456?all_steps=true&comment=true"
```

## `GET /difference_report`

Request a diff report between any two procedures/executions.

**Query params (all required except versions):** `base_type` (`PROCEDURE`|`EXECUTION`), `base_id`, `base_version` (integer, required *if* `base_type=PROCEDURE`), `target_type` (`PROCEDURE`|`EXECUTION`), `target_id`, `target_version` (integer, required *if* `target_type=PROCEDURE`)

Implementation (`DifferenceReportService.get_difference_report`): validates that `base_version`/`target_version` are present when the corresponding `*_type` is `PROCEDURE` (throws synchronously, giving a `400` before the `202` path is reached, if missing). Otherwise generates a `report_id`, returns `202`, and asynchronously fetches both sides' HTML (`procedure_html` or `execution_html` depending on type), enqueues a `diff_report` job carrying both HTML blobs, and sends a "diffing started" email. See [Data Flows → Difference report](./data-flows.md#difference-report).

```bash
curl -H "Authorization: Bearer $TOKEN" \
  "http://localhost:3003/api/v1/difference_report?base_type=PROCEDURE&base_id=PROC-1&base_version=1&target_type=PROCEDURE&target_id=PROC-1&target_version=2"
```

## `GET /executions`

Download an Excel export of executions matching a filter. **Synchronous** — the response body *is* the workbook.

**Query params:** `format=EXCEL` (required, only accepted value), plus optional filters: `execution_id`, `description`, `status` (enum of execution statuses), `completed` (boolean), `from_time`/`to_time` (UTC strings), `venue_name`, `venue_type` (enum), `run_for_score` (boolean), `test_conductor`, `procedure_id`, `version`, `institutional_id`, `institutional_release_id`.

Implementation (`ExecutionService.get_executions`): forwards all filters (plus a hardcoded `limit: 100000`) to the Core API's `executions` endpoint via `server/services/executions/excel_export.js`, builds an `ExecutionReportTable` worksheet, and returns `{ _excel_buffer, fileName: 'executions_report.xlsx' }` — `Controller.sendResponse` recognizes the `_excel_buffer` key and streams it as an attachment.

```bash
curl -H "Authorization: Bearer $TOKEN" \
  "http://localhost:3003/api/v1/executions?format=EXCEL&status=CLOSED" -o executions.xlsx
```

## `POST /search_report`

Download an Excel export of search results. **Synchronous.**

**Request body** (`application/json`, schema `SearchInput`):
```json
{ "queryBuilderParams": { /* Elasticsearch-style query builder object, required */ }, "index": "all|procedure_element|element", "format": "EXCEL" }
```

`queryBuilderParams` and `index` are required; `index` must be one of `all`, `procedure_element` or `element` (the same values Search Server accepts), otherwise the validator answers `400`.

Implementation (`SearchService.get_search_report`): note this method's signature destructures its single argument as `request` — but because it's invoked via `Controller.handleRequest(request, response, this.service.get_search_report)`, the value it receives is actually the **params object** built by `Controller.collectRequestParams` (i.e. `{ body: {...}, authorization_header }`), not the raw Express request. It paginates through the Search API (`POST search`, `limit: 10` per page) until `offset >= total`, builds a `SearchReportTable` worksheet via `server/services/search_report/excel_export.js`, and returns the same `_excel_buffer`/`fileName: 'search_report.xlsx'` shape.

```bash
curl -X POST -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" \
  -d '{"queryBuilderParams": {}, "index": "all"}' \
  "http://localhost:3003/api/v1/search_report" -o search_report.xlsx
```

## `GET /report_queue`

List jobs currently `waiting` or `active` in the shared queue. `completed`/`failed`/`delayed` jobs are never returned (`VISIBLE_STATES` in `ReportQueueService.js`; also consistent with jobs being `removeOnComplete`/`removeOnFail` — see [Data Flows](./data-flows.md)).

Response shape:
```json
{ "jobs": [ { "id": "...", "state": "waiting|active", "report_type": "PROCEDURE|EXECUTION|DIFF", "user": "...", "subject": "procedure P1 v2", "submitted_at": 1234567890, "started_at": null } ] }
```

`subject` is built by `ReportQueueService.describe(data)` from the job's `report_type` and identifying fields (e.g. `"PROCEDURE b v1 -> PROCEDURE t v2"` for a diff job).

## `DELETE /report_queue/{job_id}`

Abort a waiting or active job. Allowed for callers with the `admin` scope and for the user who submitted the job.

Implementation (`ReportQueueService.kill_job`): `404` if the job doesn't exist. `403` unless the caller has `admin` or the caller's `username` equals the job's `user_name` (both non-empty). If the job is currently `active`, best-effort `job.moveToFailed(new Error('Killed by user'), job.token || '0', false)` (so the worker's own success path — and its completion email — never runs), then `job.remove()` regardless of whether `moveToFailed` succeeded. Both worker files check `funcs.was_aborted(job)` in their `catch` block and suppress the error-notification email when a kill is detected. Response `message` differs based on `prior_state` (`'active'` vs. everything else).

```bash
curl -X DELETE -H "Authorization: Bearer $TOKEN" "http://localhost:3003/api/v1/report_queue/<job_id>"
```

## `GET /health`

Liveness check. **No authentication required** — its `security` block in `openapi.yaml` is `bearerAuth: []` (an empty scope list), and `addJWTHandler` (`server/utils/jwtAuth.js`) short-circuits with `next()` whenever the required scope list is empty, before ever inspecting the `Authorization` header.

```bash
curl "http://localhost:3003/api/v1/health"
# => 200 {"status":"OK"}
```

## Error response shape

Every non-2xx response (both from the OpenAPI-contract error branches and from the global Express error handler) uses the same shape:

```json
{ "message": "human-readable message", "details": ["...stack or detail lines..."] }
```

built by either `Service.rejectResponse` → `Controller.sendError`, or (for errors that never reach a service, e.g. invalid-JWT, request-validation failures, unmatched routes) directly by `expressServer.js`'s error middleware. See [Error Handling](./error-handling.md) for the full propagation path.

Continue to [Data Flows](./data-flows.md) for complete request-to-completion walkthroughs, or [Configuration](./configuration.md) for every environment variable these endpoints depend on.
