# Architecture

[← Home](./README.md) · Previous: [Repository Structure](./repository-structure.md) · Next: [Core Components](./core-components.md)

## Major components and responsibilities

| Component | Responsibility | Key file(s) |
| --- | --- | --- |
| **Express App** | HTTP server, middleware pipeline, CORS, static Swagger UI | `server/expressServer.js` |
| **OpenAPI Validator** | Validates every request against `openapi.yaml`; attaches `request.openapi.schema` (route metadata incl. security scopes) | `express-openapi-validator` (installed in `expressServer.js`) |
| **JWT Auth Middleware** | Reads required scopes off the matched route (or the top-level default; deny if none), verifies the bearer JWT (RS256), enforces scope intersection | `addJWTHandler` in `server/utils/jwtAuth.js` |
| **OpenAPI Router** | Dynamically resolves `x-openapi-router-controller` / `x-openapi-router-service` / `operationId` to a live controller method call | `server/utils/openapiRouter.js` |
| **Controllers** | Extract request params, delegate to the matching Service method, translate the `{code, payload}` envelope into an HTTP response | `server/controllers/*.js` |
| **Services** | All business logic; each exposes one static method per `operationId` | `server/services/*.js` |
| **Report Rendering Engine** | Fetches procedure/execution data from the Core API, renders Mustache HTML, and (separately) renders that HTML to PDF via Puppeteer | `server/services/pdf/proc_export.js` |
| **HTML Diff Engine** | Produces an `<ins>`/`<del>`-annotated HTML diff between two rendered documents | `server/services/htmldiff/htmldiff.js` |
| **Report Queue** | Shared BullMQ `Queue` named `report_queue`, backed by Redis; spins up `NUM_WORKERS` sandboxed `Worker`s pointed at a dispatcher file | `server/services/queue/report_queue.js` |
| **Queue Dispatcher** | Routes a picked-up job to the PDF or diff worker based on `job.data.report_type` | `server/services/queue/process_report.js` |
| **Workers** | Do the actual heavy lifting off the request thread: PDF render, upload, email | `server/services/workers/process_pdf.js`, `process_diff.js` |
| **Excel Exporters** | Build `.xlsx` workbooks synchronously from Core/Search API data | `server/services/executions/excel_export.js`, `server/services/search_report/excel_export.js` |
| **File Server Client** | Hand-written AWS-Sig-V2 client for the MinIO-compatible object store: signed upload, list, delete | `server/services/fileserver/file_server_client.js` |
| **PDF Retention Cleanup** | Opportunistic, 24h-throttled purge of generated report PDFs older than `PDF_RETENTION_DAYS` | `server/services/cleanup/cleanup_pdfs.js` |
| **Email Templates** | Pure functions building subject/HTML-body pairs for start/error notifications | `server/services/email/report_emails.js` |
| **Shared Utilities** | JWT username parsing, `nodemailer` sending, abort detection, axios-error normalization | `server/funcs.js` |
| **Logger** | Structured JSON logging via Winston with custom severity levels | `server/logger.js` |
| **Config** | Single source of environment-driven configuration | `server/config.js` |

## Dependencies between components

```mermaid
flowchart TD
    subgraph HTTP_Layer["HTTP layer (request thread)"]
        ExpressServer --> Validator[OpenApiValidator]
        Validator --> JWT[addJWTHandler]
        JWT --> OpenapiRouter
        OpenapiRouter --> Controllers
        Controllers --> Services
    end

    subgraph Services["Services"]
        PDFService
        DifferenceReportService
        ExecutionService
        SearchService
        ReportQueueService
        HealthService
    end

    PDFService --> ProcExport[proc_export.js\n(procedure_html / execution_html)]
    DifferenceReportService --> ProcExport
    ExecutionService --> ExecExcel[executions/excel_export.js]
    SearchService --> SearchExcel[search_report/excel_export.js]

    PDFService --> ReportQueue[(report_queue - BullMQ/Redis)]
    DifferenceReportService --> ReportQueue
    ReportQueueService --> ReportQueue

    ReportQueue --> Worker[BullMQ Worker sandbox]
    Worker --> ProcessReport[process_report.js dispatcher]
    ProcessReport --> ProcessPdf[process_pdf.js]
    ProcessReport --> ProcessDiff[process_diff.js]

    ProcessPdf --> ProcExportPdf[proc_export.js\n(procedure_pdf / execution_pdf / to_pdf)]
    ProcessDiff --> HtmlDiff[htmldiff.js]
    ProcessDiff --> ProcExportPdf

    ProcExportPdf --> Puppeteer[(Puppeteer / Chromium)]
    ProcExport --> CoreAPI[(Ingenium Core API)]
    ExecExcel --> CoreAPI
    SearchExcel --> SearchAPI[(Ingenium Search API)]

    ProcessPdf --> FileServer[(File/Object store\nsigned PUT)]
    ProcessDiff --> FileServer
    ProcessPdf --> SMTP[(SMTP relay)]
    ProcessDiff --> SMTP
    PDFService --> SMTP
    DifferenceReportService --> SMTP

    PDFService --> Cleanup[cleanup_pdfs.js\ntrigger_cleanup]
    DifferenceReportService --> Cleanup
    Cleanup --> FileServerClient[file_server_client.js\nlist_objects / delete_object]
    FileServerClient --> FileServer
```

## Control flow: how a route is dispatched

There is no per-endpoint route registration in Express. Instead:

1. `ExpressServer.setupMiddleware()` (`server/expressServer.js`) installs `OpenApiValidator` against `server/api/openapi.yaml`. Any request matching a path in the contract gets `request.openapi = { schema, pathParams, ... }` attached; requests validated invalid against schema are rejected by the validator before reaching application code.
2. `addJWTHandler` (`server/utils/jwtAuth.js`) reads `request.openapi.schema.security` (falling back to the top-level `security`), looks for a `bearerAuth` entry, and treats its scope list as `required_scopes`. No entry anywhere → `401`. An empty list → `next()` with **no token check at all**. Otherwise it verifies the bearer JWT and checks scope intersection.
3. `openapiRouter()` (`server/utils/openapiRouter.js`) reads `x-openapi-router-controller`, `x-openapi-router-service`, and `operationId` off the same schema object, looks up the controller class and service module by name in the `controllers`/`services` index exports, instantiates `new controllers[controllerName](services[serviceName])`, and calls `apiController[operationId](request, response, next)`.
4. The controller method (generated pattern, one per resource) calls `Controller.handleRequest(request, response, this.service.<operationId>)`, which extracts path/query/body params per the OpenAPI parameter list (`Controller.collectRequestParams`), adds `authorization_header`, invokes the service method, and converts its `{code, payload}` return value into either `response.json(...)`, a raw `response.end(...)`, or — for the `_excel_buffer` payload shape — a binary `.xlsx` attachment (`Controller.sendResponse`).

Because controller→service resolution happens by **string name lookup** at request time (not by static `require`), adding a new endpoint means updating `openapi.yaml`'s `x-openapi-router-controller`/`x-openapi-router-service`, and registering the new controller/service class in `server/controllers/index.js` / `server/services/index.js` — see [Extending the Service](./extending.md).

## Key architectural decision: HTML is rendered at request time, PDF at worker time

For PDF and diff reports, `PDFService`/`DifferenceReportService` do **not** enqueue a job first and let the worker fetch data. Instead, inside a `setImmediate` callback (still on the API process, but off the synchronous request path), they call `procedure_html`/`execution_html` (`server/services/pdf/proc_export.js`) to fetch Core API data and render the Mustache template **before** calling `report_queue.add(...)`. The rendered HTML string(s) are embedded directly in `job.data`. Only then does the worker (`process_pdf.js`/`process_diff.js`) run Puppeteer against that already-rendered HTML.

- **Observed effect:** the `authorization_header` used to call the Core API never needs to be persisted in Redis or handed to the worker — only the resulting HTML does. Job payloads are self-contained HTML blobs.
- **Observed effect:** if the Core API fetch or Mustache render fails, the job is **never created** — the requester only gets an error email, not a queued-then-failed job.
- The repository does not document *why* this split was chosen (vs. having the worker fetch+render); the above is inferred directly from `server/services/PDFService.js`, `server/services/DifferenceReportService.js`, and `server/services/workers/process_pdf.js`/`process_diff.js`.

## Key architectural decision: sandboxed BullMQ workers

`server/services/queue/report_queue.js` creates workers by passing a **file path** (`services/queue/process_report.js`) as the processor argument to `new bullmq.Worker(...)`. This is BullMQ's "sandboxed processor" mode: each job is executed in a separate forked Node.js process, not in the main Express event loop. This isolates Puppeteer/Chromium crashes and long-running renders from the HTTP-serving process. `config.NUM_WORKERS` controls how many such worker processes are started.

## Key architectural decision: queue is wiped on boot

`report_queue.js`'s `init_queue()` calls `reset_queue()` unconditionally on module load (which happens once per process, the first time any service `require`s `./queue/report_queue`). `reset_queue()` pauses the queue and `clean(0, 0, ...)`s every state (`completed`, `failed`, `active`, `delayed`, `paused`) before resuming — i.e. **all Redis-persisted job state for this queue is discarded every time the service restarts.** There is no cross-restart job history or resume-in-place behavior. This is an observed implementation detail, not documented rationale.

## Abstractions worth knowing

- **Response envelope** (`server/services/Service.js`): every service method resolves to `{ code, payload }` via `Service.successResponse(payload, code=200)` or `Service.rejectResponse(message, error, code=500)`. `Controller.sendResponse`/`sendError` are the only code that understands this envelope.
- **`_excel_buffer` payload convention**: a service can return `{ _excel_buffer: Buffer, fileName: string }` as its payload to signal "stream this as an `.xlsx` attachment" instead of JSON — see `Controller.sendResponse` in `server/controllers/Controller.js`.
- **`report_type` discriminator**: BullMQ job data always carries a `report_type` of `'PROCEDURE'`, `'EXECUTION'`, or `'DIFF'`, used both by `process_report.js` to pick a worker and by `ReportQueueService.describe()` to build a human-readable job summary.

Continue to [Core Components](./core-components.md) for a per-module deep dive, or [Data Flows](./data-flows.md) for sequence diagrams of complete request lifecycles.
