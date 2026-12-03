# Extending the Service

[← Home](./README.md) · Previous: [Error Handling](./error-handling.md) · Next: [Troubleshooting](./troubleshooting.md)

This codebase was originally produced by the [OpenAPI Generator](https://openapi-generator.tech) (`server/.openapi-generator/VERSION` records generator version `4.2.3`), and the contract-first pattern it established is still how the router, controllers, and services fit together (`server/README.md` documents this scaffolding in detail — read it alongside this page). Extending the service means working *with* that pattern, not around it.

## Adding a new endpoint

1. **Define it in the contract first.** Add a new path/operation to `server/api/openapi.yaml`, including:
   - `operationId` — the method name that will exist on both the controller and the service.
   - `x-openapi-router-controller` — the controller class name (existing or new) that `openapiRouter.js` will look up in `server/controllers/index.js`.
   - `x-openapi-router-service` — the service class/module name it will look up in `server/services/index.js`.
   - `security` — a `bearerAuth` entry with the scope(s) required (or `bearerAuth: []` to skip auth entirely, as `/health` does — see [Security](./security.md)). An operation without its own `security` inherits the top-level `security` (`basic`); if neither exists, the operation is denied with `401`.
   - Parameters/request body/responses, using `$ref`s into `components/schemas` where practical (see `ErrorResponse`, `HealthStatus`, `SearchInput` for existing examples).
2. **Add or extend a controller.** If reusing an existing resource, add a method to that controller following the existing pattern exactly:
   ```js
   async my_new_operation(request, response) {
     request.setTimeout(config.REPORT_TIMEOUT); // only if this is a long-running report operation
     await Controller.handleRequest(request, response, this.service.my_new_operation);
   }
   ```
   If introducing a new resource, create `server/controllers/MyNewController.js` following the shape in `server/controllers/HealthController.js` (simplest) or `server/controllers/PDFController.js` (if it needs `setTimeout`), and register it in `server/controllers/index.js`.
3. **Add or extend a service.** Implement `static async my_new_operation(params)` (or return a `new Promise(...)`, both patterns exist in this codebase — see `HealthService`/`SearchService` for the Promise style and `PDFService` for the async/await style) that resolves with `Service.successResponse(payload, code)` or `Service.rejectResponse(message, error, code)`. `params` is whatever `Controller.collectRequestParams` built for this operation — one key per declared path/query parameter, plus `body` if a `requestBody` is declared, plus `authorization_header` always. Register the new service class in `server/services/index.js` using the exact name referenced by `x-openapi-router-service`.
4. **If the operation is long-running**, follow the `PDFService`/`DifferenceReportService` pattern: generate a `report_id` (`uuidv4()`), return `202` synchronously, and defer the real work into a `setImmediate` callback that enqueues a BullMQ job on `report_queue` (see [Data Flows](./data-flows.md#procedureexecution-pdf-report)). If it's fast enough to do inline (like the Excel exports), just `await` it directly and return the result.
5. **Add tests.** Follow the pattern in `server/tests/unit/`: mock `../../logger` (and `../../services/queue/report_queue` if your service touches the queue) at the top of the file, then exercise every branch of your service/controller. Coverage is enforced at 100% for any file not explicitly excluded in `jest.config.js` — see [Testing](./testing.md).

## Adding a new report type to the queue

If the new report type needs its own worker (beyond `PROCEDURE`/`EXECUTION`/`DIFF`):

1. Add a branch to `server/services/queue/process_report.js`'s dispatcher for the new `report_type` value.
2. Create `server/services/workers/process_<newtype>.js` following the shape of `process_pdf.js`/`process_diff.js`: read whatever pre-computed data the request-time service embedded in `job.data`, do the heavy lifting, upload if applicable, email the result, and in the `catch` block check `funcs.was_aborted(job)` before sending an error email.
3. Have the request-time service (in `server/services/`) build the job payload with a `report_type` field matching the new dispatcher branch, and call `report_queue.add(...)` with `jobId` set to the `report_id` returned to the client.
4. If the new report type should appear in `GET /report_queue`, add a case to `describe(data)` in `server/services/ReportQueueService.js`.

## Adding a new PDF/HTML rendering feature

Changes to how procedure/execution HTML is built belong in `server/services/pdf/proc_export.js` (`get_view_elements` and its `adv_*`/`get_*` helpers) and `server/services/pdf/procedure.mustache`. Changes to how the *rendered* PDF looks (headers/footers/margins/page format) belong in `to_pdf`. Because `services/pdf/**` is excluded from the coverage threshold (see [Testing](./testing.md)), there's no automated safety net here beyond whatever manual verification you do — treat changes to this file with extra care, and consider generating a real PDF locally (`npm start`, then call a `pdf_*` endpoint against real or mocked Core API data) before relying on unit tests alone.

## Extending configuration

Add new environment variables to `server/config.js` following the existing `process.env.X || default` pattern, document the default/consumer in [Configuration](./configuration.md), and add a corresponding assertion to `server/tests/unit/config.test.js` (which enumerates every variable it expects to test — see `ENV_KEYS` at the top of that file).

## Contribution workflow (from the root README)

1. Branch off `devel`.
2. Make changes under `server/`; add/update tests under `server/tests/unit/`.
3. Run `npm test` (or `npm run test:coverage`) and ensure the suite — including the 100% coverage threshold — passes.
4. Open a PR targeting `devel`; the GitHub Actions `test` and `docker` jobs (see [CI/CD](./ci-cd.md)) must pass before merging.

There is no `CONTRIBUTING.md` in this repository beyond what the root `README.md` states.

Continue to [Troubleshooting](./troubleshooting.md) for documented gotchas you may hit while doing any of the above.
