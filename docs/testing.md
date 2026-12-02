# Testing

[← Home](./README.md) · Previous: [Development](./development.md) · Next: [CI/CD](./ci-cd.md)

## Framework & configuration

- **Framework:** Jest 29 (`devDependencies.jest` in `server/package.json`).
- **Config:** `server/jest.config.js`.
- **Test location/match pattern:** `**/tests/unit/**/*.test.js` — every test file lives flat under `server/tests/unit/`.
- **Environment:** `node` (no DOM/browser environment).
- `clearMocks: true`, `restoreMocks: true` — every mock is automatically cleared/restored between tests, so tests don't need manual `afterEach` cleanup for jest mocks.

Run the suite:

```bash
cd server
npm test              # single run
npm run test:watch    # watch mode
npm run test:coverage  # with coverage report (this is what CI runs)
```

## Coverage policy

`jest.config.js` enforces a **100% coverage threshold** (branches, functions, statements, lines) globally — but only over an explicitly scoped file set (`collectCoverageFrom`). The following are **excluded from coverage collection entirely**, per the comment in `jest.config.js`:

| Excluded | Stated reason |
| --- | --- |
| `index.js` | Process bootstrap |
| `expressServer.js` | Express wiring — exercised by integration tests, not unit tests |
| `services/queue/report_queue.js` | Connects to Redis/BullMQ on import; needs live infrastructure |
| `services/pdf/**` | Puppeteer render + upstream API/Mustache rendering |
| `services/htmldiff/**` | Large, performance-tuned HTML diff algorithm; "warrants its own dedicated test suite" |
| `**/node_modules/**`, `**/tests/**`, `**/coverage/**`, `jest.config.js`, `api/**`, `scripts/**`, `data/**` | Not application code under test |

Everything else — `config.js`, `funcs.js`, `logger.js`, `controllers/**`, `services/*.js` (top-level service classes), `services/email/**`, `services/executions/**`, `services/search_report/**`, `services/queue/process_report.js`, `services/workers/**`, `utils/**` — is expected to be **fully** covered.

The JWT/scope check is not part of this exclusion: it lives in `utils/jwtAuth.js` and is fully covered.

**Practical implication:** if you touch `proc_export.js`, `htmldiff.js`, `expressServer.js`, `index.js`, or `report_queue.js`, `npm run test:coverage`'s 100% threshold will not catch regressions there — those modules are intentionally left to integration testing (not present in this repository) or, for `htmldiff.js`, a dedicated suite that doesn't currently exist.

## Test inventory

| Test file | Exercises |
| --- | --- |
| `Controller.test.js` | `controllers/Controller.js` — `sendResponse`, `sendError`, `collectFiles`, `collectRequestParams`, `handleRequest` |
| `controllers.test.js` | `controllers/index.js` — every controller export resolves and constructs |
| `Service.test.js` | `services/Service.js` — `successResponse`/`rejectResponse` envelope shapes |
| `services_index.test.js` | `services/index.js` — every service export resolves |
| `HealthService.test.js` | `services/HealthService.js` |
| `PDFService.test.js` | `services/PDFService.js` — both operations, including the `setImmediate`-deferred branch, email failures, and synchronous-throw path |
| `DifferenceReportService.test.js` | `services/DifferenceReportService.js` — validation, both HTML-fetch branches, queueing, emails |
| `ExecutionService.test.js` | `services/ExecutionService.js` |
| `SearchService.test.js` | `services/SearchService.js` |
| `ReportQueueService.test.js` | `services/ReportQueueService.js` — `_describe`, `_summarize_job`, `list_jobs`, `kill_job` including the admin-or-owner check (including the internal-only `_describe`/`_summarize_job` exports) |
| `executions_excel_export.test.js` | `services/executions/excel_export.js` |
| `search_excel_export.test.js` | `services/search_report/excel_export.js` — including the internal-only `_generateExcelWorkbook` export |
| `report_emails.test.js` | `services/email/report_emails.js` |
| `process_report.test.js` | `services/queue/process_report.js` — dispatch by `report_type` |
| `process_pdf.test.js` | `services/workers/process_pdf.js` — render/upload/email happy paths and every failure branch, including abort suppression |
| `process_diff.test.js` | `services/workers/process_diff.js` — same shape as `process_pdf.test.js` |
| `file_server_client.test.js` | `services/fileserver/file_server_client.js` — signing, `upload_file`/`upload_to_file_server`, `list_objects` XML parsing/pagination, `delete_object` |
| `cleanup_pdfs.test.js` | `services/cleanup/cleanup_pdfs.js` — disabled/throttle/in-flight guards, key-pattern matching, age resolution, delete/skip/error accounting |
| `jwtAuth.test.js` | `utils/jwtAuth.js` — every auth rule with real RS256 tokens signed by a throwaway key (pass-through, public, top-level fallback, deny by default, 401/403 cases, object and string scopes), plus a check that the real `openapi.yaml` has `health_get` as its only public operation |
| `openapiRouter.test.js` | `utils/openapiRouter.js` — pass-through, dispatch, unknown-controller, and throwing-operation branches |
| `errorMessages.test.js` | `utils/errorMessages.js` |
| `config.test.js` | `config.js` — defaults and every environment-variable override |
| `funcs.test.js` | `funcs.js` |
| `logger.test.js` | `logger.js` |

## Shared test doubles (`server/tests/unit/mocks/`)

- **`mockLogger.js`** — `create()` returns a jest-mock object with every custom winston level (`critical/error/warning/info/debug/trace`) as a `jest.fn()`. Used via `jest.mock('../../logger', () => require('./mocks/mockLogger').create())` at the top of nearly every test file, since `logger.js` itself isn't mocked away by default.
- **`mockQueue.js`** — `create()` returns `{ report_queue }` with `add`, `getJob`, `getJobs`, `getJobCounts`, `getActiveCount`, `getWaitingCount` all as `jest.fn()`s (most pre-resolved to sensible defaults). Used via `jest.mock('../../services/queue/report_queue', () => require('./mocks/mockQueue').create())` — **required** in any test that transitively imports the real `report_queue.js`, since that module connects to Redis on import.
- **`testHelpers.js`** — framework-agnostic factories:
  - `makeJob(overrides)` — a fake BullMQ `Job` (`id`, `data`, `timestamp`, `processedOn`, `token`, `getState`, `moveToFailed`, `remove`).
  - `makeResponse()` — a fake Express `Response` recorder (`status`, `set`, `json`, `send`, `end`, `type`, plus `statusCode`/`headers`/`body`/`ended` you can assert against).
  - `withEnv(overrides, fn)` — temporarily sets/deletes `process.env` keys for the duration of `fn()`, restoring the original values afterward.

## Test patterns worth knowing

- Modules with side effects at `require` time (`logger.js`, `services/queue/report_queue.js`) are **always** mocked via `jest.mock(...)` before the module under test is required — see the top of `PDFService.test.js`, `ReportQueueService.test.js`, `process_pdf.test.js`, etc.
- `PDFService.test.js` and `DifferenceReportService.test.js` mock `global.setImmediate` (`jest.spyOn(global, 'setImmediate').mockImplementation(cb => scheduled.push(cb))`) so the deferred async work can be triggered deterministically with an explicit `await runScheduled()` helper, rather than relying on real event-loop timing.
- `process_pdf.test.js`/`process_diff.test.js` set `process.env.FILE_SERVER_ACCESS_KEY`/`SECRET_KEY`/`MEDIA_BUCKET`/`ING_SERVER`/`FILE_SERVER_API_HOST` directly at the top of the file (module-scope), since `config.js` reads them once at import time.
- `config.test.js` uses `jest.resetModules()` plus manual env save/restore (not `withEnv`) to test `config.js`'s defaults and overrides in isolation, since `require('../../config')` must be re-evaluated for each scenario.
- Internal-only helpers that aren't part of a service's public API but are unit-tested anyway are exported as underscore-prefixed properties, e.g. `ReportQueueService._describe`/`_summarize_job`, `search_report/excel_export.js`'s `_generateExcelWorkbook`, and `logger.js`'s `log.json_formatter`.

## What's not covered by this suite

- **Integration/E2E tests** — none exist in this repository. The exclusions above (`expressServer.js`, `index.js`, `report_queue.js`, `services/pdf/**`) are explicitly deferred to "integration tests" that are not present in this codebase.
- **HTML diff algorithm correctness** — `htmldiff.js` has no dedicated test file despite the `jest.config.js` comment calling for one.
- **CI does not run linting** — there is no lint script to run (see [Development](./development.md)).

Continue to [CI/CD](./ci-cd.md) to see exactly how `npm run test:coverage` is invoked in automation.
