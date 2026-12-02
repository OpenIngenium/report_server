# Project Overview

[← Home](./README.md) · Next: [Repository Structure](./repository-structure.md)

## What this service does

`report_server` (npm package `ingenium-report-service`) is an asynchronous, report-generation microservice for the **Ingenium** test-procedure execution platform. It does not own procedure/execution data itself — it is a downstream consumer of the **Ingenium Core API** and **Ingenium Search API**, and a producer of PDF/Excel artifacts that are uploaded to a file/object store and delivered to the requester by email.

Observed capabilities, each backed by a distinct service/controller pair (see [API Reference](./api-reference.md)):

- **Procedure PDF reports** — `PDFService.pdf_procedure_get` (`server/services/PDFService.js`)
- **As-Run (execution) PDF reports** — `PDFService.pdf_execution_get`
- **Difference ("diff") reports** between any pair of procedures/executions — `DifferenceReportService.get_difference_report` (`server/services/DifferenceReportService.js`)
- **Excel export of execution lists** — `ExecutionService.get_executions` (`server/services/ExecutionService.js`)
- **Excel export of search results** — `SearchService.get_search_report` (`server/services/SearchService.js`)
- **Report queue introspection/abort** — `ReportQueueService.list_jobs` / `kill_job` (`server/services/ReportQueueService.js`)
- **Liveness check** — `HealthService.health_get` (`server/services/HealthService.js`)

## Why asynchronous?

PDF rendering (Puppeteer/Chromium) and HTML diffing can take a long time for large procedures/executions. Report-generation endpoints (`pdf_procedure_get`, `pdf_execution_get`, `get_difference_report`) therefore return `202 Accepted` with a `report_id` immediately, then do the actual work on a shared BullMQ/Redis queue. The requester gets no polling endpoint for report completion — instead they receive **email notifications** when the report starts and again when it's ready (or fails). `GET /report_queue` and `DELETE /report_queue/{job_id}` exist to inspect/abort in-flight jobs (`server/services/ReportQueueService.js`): any user can list the queue, and a job can be aborted by an admin or by the user who requested it. They are not a way for the requester to poll their own report.

Excel export endpoints (`get_executions`, `get_search_report`) are synchronous — they fetch data, build an `.xlsx` workbook with `exceljs`, and stream it back in the same HTTP response (`Controller.sendResponse` special-cases a `_excel_buffer` payload key — see `server/controllers/Controller.js`).

## Technology stack (observed)

| Concern | Technology | Where |
| --- | --- | --- |
| HTTP framework | Express 4 | `server/expressServer.js` |
| API contract & validation | OpenAPI 3.0 + `express-openapi-validator` | `server/api/openapi.yaml`, `server/expressServer.js` |
| Interactive API docs | `swagger-ui-express` at `/api-docs` | `server/expressServer.js` |
| Auth | `jsonwebtoken` (RS256 bearer JWT) | `server/utils/jwtAuth.js` (`addJWTHandler`) |
| Job queue / async workers | `bullmq` (Redis-backed) | `server/services/queue/`, `server/services/workers/` |
| PDF rendering | `puppeteer` (headless Chromium) | `server/services/pdf/proc_export.js` |
| HTML templating | `mustache` | `server/services/pdf/procedure.mustache` |
| Charting inside PDFs | `echarts` (injected into the Puppeteer page) | `server/services/pdf/proc_export.js` |
| HTML diffing | custom/derived `htmldiff.js` | `server/services/htmldiff/htmldiff.js` |
| Excel generation | `exceljs` | `server/services/executions/excel_export.js`, `server/services/search_report/excel_export.js` |
| Email | `nodemailer` (SMTP) | `server/funcs.js`, `server/services/email/report_emails.js` |
| Logging | `winston` (custom levels, JSON output) | `server/logger.js` |
| HTTP client to upstream APIs | `axios` | `server/services/pdf/proc_export.js`, excel export modules, workers |

## High-level architecture (at a glance)

```mermaid
flowchart LR
    Client -->|HTTPS + Bearer JWT| Express[Express App\nserver/expressServer.js]
    Express --> Validator[OpenApiValidator]
    Validator --> Auth[addJWTHandler]
    Auth --> Router[openapiRouter]
    Router --> Controller[Controller]
    Controller --> Service[Service]
    Service -->|sync| Excel[Excel export\nexceljs]
    Service -->|async 202| Queue[(BullMQ report_queue\nRedis)]
    Queue --> Worker[BullMQ Worker\nprocess_report.js]
    Worker --> PDFWorker[process_pdf.js]
    Worker --> DiffWorker[process_diff.js]
    PDFWorker --> Puppeteer[Puppeteer/Chromium]
    DiffWorker --> HtmlDiff[htmldiff.js]
    DiffWorker --> Puppeteer
    PDFWorker --> FileServer[(File/Object Store)]
    DiffWorker --> FileServer
    PDFWorker --> SMTP[(SMTP relay)]
    DiffWorker --> SMTP
    Service -.HTML render fetch.-> CoreAPI[(Ingenium Core API)]
    Service -.search/list.-> SearchAPI[(Ingenium Search API)]
```

See [Architecture](./architecture.md) for the full component breakdown and [Data Flows](./data-flows.md) for step-by-step request lifecycles.

## Deployment context (from the repository)

- Runs as a single container built from the root `Dockerfile`, which bundles system Chromium for Puppeteer.
- Expects a reachable Redis instance (`REDIS_HOST`/`REDIS_PORT`) for the job queue.
- Expects network access to the Ingenium Core API, Search API, a file/object server, and an SMTP relay — none of which are part of this repository. See [Configuration](./configuration.md).
- CI/CD runs via GitHub Actions (`.github/workflows/ci.yml` — test + Docker build). See [CI/CD](./ci-cd.md).
