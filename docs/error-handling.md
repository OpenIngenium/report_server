# Error Handling

[← Home](./README.md) · Previous: [Security](./security.md) · Next: [Extending the Service](./extending.md)

Error handling in this service has four distinct layers, each with its own shape. Understanding which layer an error surfaces from tells you where to look when debugging.

## Layer 1: Request validation (before any application code runs)

`express-openapi-validator` rejects requests that don't conform to `openapi.yaml` (missing required params, wrong types, invalid enum values, etc.) before `addJWTHandler` or `openapiRouter()` ever run. These errors flow to Express's error-handling middleware (Layer 4 below) automatically, via Express's standard error-middleware mechanism.

## Layer 2: Auth failures

`addJWTHandler` (`server/utils/jwtAuth.js`) short-circuits with an explicit response for each failure mode rather than delegating to the generic error handler:

| Condition | Response |
| --- | --- |
| Operation has no `bearerAuth` security, neither its own nor the top-level one | `401 { message: "Endpoint has no security definition" }` |
| No `Authorization` header (or doesn't start with `Bearer `) | `401 { message: "JWT token was not provided" }` |
| `jwt.verify` throws | `401 { message: "Invalid JWT token", details: [e.toString()] }` |
| Token valid but scopes don't intersect the route's required scopes (including a token with no `scopes` claim) | `403 { message: "user does not have the permission" }` |

One service adds its own authorization check: `ReportQueueService.kill_job` returns `403 { message: "Only admins or the user who requested the report can abort it", details: [...] }` when a caller without `admin` tries to abort another user's job.

See [Security](./security.md) for the full flow.

## Layer 3: Service-level errors (the `{code, payload}` envelope)

Every business-logic service method is written to **resolve**, never reject, with `Service.successResponse(payload, code)` or `Service.rejectResponse(message, error, code)` (`server/services/Service.js`):

```js
Service.rejectResponse(message, error, code = 500)
// => { code, payload: { message, details: [error.message || error.toString(), ...error.stack.split('\n')] } }
```

`Controller.handleRequest` (`server/controllers/Controller.js`) awaits the service call in a single `try`/`catch`; because services resolve rather than reject on error, the `catch` branch is only reached if a service implementation itself has a bug that throws synchronously outside its own internal handling (e.g. `PDFService`'s synchronous-throw test case, where `uuidv4()` itself throws before the `try` around it). `Controller.sendResponse`/`sendError` then translate the envelope into the actual HTTP response — see [Core Components → Controllers](./core-components.md#controllers).

**Pattern used by every "accept-then-queue" service** (`PDFService`, `DifferenceReportService`): validation and job-scheduling errors that happen *synchronously* (e.g. missing `base_version` for a `PROCEDURE` diff) produce a `400` via `Service.rejectResponse`. Errors that happen *inside the deferred `setImmediate` callback* (Core API fetch failures, Mustache render failures) **cannot** flow back to the HTTP response, because the `202` has already been sent — instead they're logged and reported via an error email (see below). This is a structural consequence of the async design, not a separate error-handling mechanism.

## Layer 4: Global Express error handler

Installed by `ExpressServer.addErrorHandler()` (`server/expressServer.js`), only at `launch()` time (after every other middleware):

```js
this.app.use('*', (req, res) => res.status(404).send(JSON.stringify({ error: `path ${req.baseUrl} doesn't exist` })));
this.app.use((error, req, res, next) => {
  const statusCode = error.status || 500;
  let errorResponse = error.error || error.errors || error.message || 'Unknown error';
  if (commonErrorCodes.includes(statusCode)) {
    errorResponse = `${getHttpErrorMessage(statusCode, 'request')}${error.message ? ` Details: ${error.message}` : ''}`;
    log.error(`HTTP ${statusCode} error: ...`);
  }
  res.status(statusCode).type('json').json({ message: errorResponse });
});
```

This catches: unmatched routes (404), and any error forwarded via Express's `next(err)` mechanism that wasn't already handled by a controller — most notably, errors raised by `server/utils/openapiRouter.js`'s own `handleError` (unresolvable controller name, or an operation method throwing before reaching `Controller.handleRequest`'s own `try`/`catch`), which calls `next(JSON.stringify({ code, error }))`.

`getHttpErrorMessage(statusCode, context)` (`server/utils/errorMessages.js`) supplies the human-readable text for standard codes 400–504.

## Upstream (Core/Search API) error normalization

`funcs.transform_axios_error(err)` (`server/funcs.js`) is the single place that turns an `axios` error from a Core/Search API call into a consistent shape:

```js
{ message, details: [], error_type: '', error_source: '', http_code_at_source: 0 }
```

It prefers the upstream response body's own `message`/`details`/`error_type`/`error_source`/`http_code_at_source` fields when the upstream API returned a structured JSON error; otherwise falls back to `err.message`/`err.stack`. Called from `proc_export.js` (every Core API call inside `procedure_html`/`execution_html`/`get_procedure_info`), `executions/excel_export.js`, and `search_report/excel_export.js`. The resulting object is then passed straight to `Service.rejectResponse` by the calling service.

## Upload error normalization

`getUploadErrorMessage(error, bufferSizeMB, uploadType)` (`server/utils/errorMessages.js`) is specific to the file-server `PUT` in `process_pdf.js`/`process_diff.js`'s `upload_to_file_server`. It maps: HTTP status codes (via `getHttpErrorMessage`, with a special case for `413` mentioning the buffer size), `ECONNREFUSED`, `ETIMEDOUT`/`ESOCKETTIMEDOUT`, `ENOTFOUND`, and axios's `ERR_FR_MAX_BODY_LENGTH_EXCEEDED`/`maxBodyLength` message, to actionable text. The resulting `Error` is thrown and caught by the worker's outer `try`/`catch`.

## Worker error handling & retries

Both `process_pdf.js` and `process_diff.js` wrap their entire body in one outer `try`/`catch`. Each internal step (render, upload, email) has its own nested `try`/`catch` that logs a specific message and re-throws (`throw Error(msg)`), so the outer catch always has a step-specific message even though it only runs once. The outer catch then:

```js
if (await funcs.was_aborted(job)) {
  log.info(`... aborted by user; suppressing error email ...`);
  return;
}
// otherwise build + send an error email via report_emails.pdf_error / diff_error
```

**No automatic retry.** Jobs are added with `attempts: 1` (`PDFService`, `DifferenceReportService`) — a failed job is not retried by BullMQ; the only "recovery" is the requester submitting a new request. `removeOnComplete: true`/`removeOnFail: true` also means failed jobs don't linger in Redis for inspection after the fact — the error email is the only durable record of a failure.

BullMQ's own worker-level `error` event handler (`report_queue.js`) specifically downgrades `"Missing lock for job"` errors to `info` — this is the expected race when `kill_job` removes a job the worker is still actively processing (see [Data Flows → Report queue abort](./data-flows.md#report-queue-abort)); it is not treated as an application error.

## User-facing errors

- **HTTP responses**: always `{ message: string, details: string[] }` (see [API Reference → Error response shape](./api-reference.md#error-response-shape)).
- **Email**: `report_emails.pdf_error`/`diff_error` produce an HTML email whose body includes the raw `message` from whatever error occurred, addressed directly to the requester (`funcs.send_email`) — this is the *only* notification path for errors that occur after a `202` has already been returned.

Continue to [Extending the Service](./extending.md) to see how to add a new endpoint that follows these same patterns, or [Troubleshooting](./troubleshooting.md) for specific documented gotchas.
