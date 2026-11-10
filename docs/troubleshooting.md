# Troubleshooting

[← Home](./README.md) · Previous: [Extending the Service](./extending.md)

Every item below is drawn directly from in-repository comments, tests, or configuration — not speculation. If you hit something not listed here, it is not documented in this repository.

## "Every scoped request returns 401 Invalid JWT token"

`PUBLIC_PEM` defaults to `''`. `jsonwebtoken.verify` cannot validate an RS256 signature against an empty key, so it throws for any real token, and `addJWTHandler` (`server/expressServer.js`) turns that into `401`. **Fix:** set `PUBLIC_PEM` to the PEM-encoded RSA public key matching whatever service issues your JWTs. `/health` is unaffected (no auth required) — use it to confirm the server itself is up before debugging auth. See [Security](./security.md) and [Configuration](./configuration.md#authentication).

## "Request should have required property 'headers'" from `express-openapi-validator`

Documented directly in `server/expressServer.js`:

> Node ≥19 exposes `IncomingMessage#headers` as a lazy, non-enumerable getter inherited from the prototype (previously it was an own enumerable property). `express-openapi-validator` validates requests by shallow-copying `req` via `Object.assign`, which only copies own enumerable properties, so `headers` was silently dropped and every request failed schema validation with `"request should have required property 'headers'"`.

The fix is already applied (a middleware installed just before `OpenApiValidator` that force-defines `req.headers` as an own enumerable property) — if you see this error again, check whether that middleware (in `setupMiddleware()`) was accidentally removed or reordered relative to `OpenApiValidator.install(app)`.

## `worker N: Missing lock for job <id>` in the logs

Expected, not a bug — documented in `server/services/queue/report_queue.js`: this happens when `DELETE /report_queue/{job_id}` (`ReportQueueService.kill_job`) moves an **active** job to `failed` and removes it out from under the worker that's still processing it. The worker's `error` event handler specifically matches `/Missing lock for job/` and logs it at `info` rather than `error`. If you see this at `error` level, something else changed the matching/log-level logic.

## PDF generation is slow or times out on documents with embedded external images

Documented in `server/services/pdf/proc_export.js`: `to_pdf` uses `page.setContent(..., { waitUntil: 'networkidle2', timeout: config.HTML_TIMEOUT })` specifically because `networkidle0` was observed to take ~2 minutes when a document embedded an external image (the comment names an internal image host) that required login and never finished loading. If PDF generation is slow, check whether the source content embeds external images that the rendering environment can't reach or authenticate to — `HTML_TIMEOUT` (default 300000ms) is the ceiling before this fails outright.

## Puppeteer/Chromium fails to launch (sandbox errors) in Docker/CI

`to_pdf` launches Chromium with `--no-sandbox --disable-setuid-sandbox --single-process --no-zygote`. These flags exist because the container runs as an unprivileged `node` user (see the `Dockerfile` — `USER node`), and Chromium's sandbox normally needs privileges that aren't available in that context. If you change the Dockerfile's user/privilege model, revisit whether these flags are still necessary (or newly insufficient).

## Leftover/zombie Chromium processes

`to_pdf`'s `finally` block explicitly calls `browser.close()` and then kills `browser.process().pid`, with an in-line reference to [puppeteer/puppeteer#1825](https://github.com/puppeteer/puppeteer/issues/1825) — a known Puppeteer issue where the Chromium process can outlive `browser.close()`. If you see accumulating Chromium processes on a worker host, confirm this cleanup path is actually being reached (e.g. it's skipped if the process crashes in a way that bypasses the `finally`, though that would be unusual for a `try/catch/finally`).

## Froala-authored HTML breaks PDF rendering (`calc(0%)`)

`sanitize_html_str` in `proc_export.js` exists specifically to rewrite `calc(0%)` (produced by the Froala rich-text editor for some inline styles) to `0%`, with the in-line comment giving the exact offending pattern (`style="width: 100%; margin-left: calc(0%);"`). If you see new Chromium CSS-parsing failures from Froala-authored content, look for other `calc(...)` patterns Chromium's headless renderer can't handle and extend this function rather than the template.

## Report queue history disappears after every restart

Not a bug — `report_queue.js`'s `init_queue()` unconditionally wipes all `completed`/`failed`/`active`/`delayed`/`paused` jobs on every process start (`reset_queue()`). If you're trying to inspect a failed job after restarting the service, it's already gone; you'll need to reproduce the failure and inspect logs/emails instead. See [Architecture → queue is wiped on boot](./architecture.md#key-architectural-decision-queue-is-wiped-on-boot).

## An aborted job doesn't stop immediately

`DELETE /report_queue/{job_id}` marks an active job failed and removes it from BullMQ's bookkeeping, but does **not** forcibly terminate whatever native work (e.g. an in-flight Puppeteer render) the worker had already started — this is stated directly in `ReportQueueService.kill_job`'s doc comment. The in-flight work finishes on its own; its result is simply discarded (no error email, no upload) once the worker's `catch` block detects `funcs.was_aborted(job)`.

## No lint/format errors are ever reported, even though source files have `eslint-disable` comments

There is no ESLint configuration or dependency in this repository (`server/package.json` has no lint script and no `eslint` devDependency). Comments like `/* eslint-disable no-unused-vars */` (top of most `services/*.js` files) and `// eslint-disable-next-line no-unused-vars` (`expressServer.js`) are currently inert — they were presumably meaningful under a prior or externally-run ESLint setup that isn't part of this repository today. Don't assume a lint step will catch anything locally or in CI (see [CI/CD](./ci-cd.md)).

## File uploads fail with connection or "not found" errors

If `FILE_SERVER_API_HOST`, `MEDIA_BUCKET`, `FILE_SERVER_ACCESS_KEY`, or `FILE_SERVER_SECRET_KEY` are unset/incorrect, `process_pdf.js`/`process_diff.js`'s `upload_to_file_server` will fail and surface a message built by `getUploadErrorMessage` (`server/utils/errorMessages.js`) — check the report's error email for the specific failure mode (`ECONNREFUSED`, `ENOTFOUND`, timeout, or a `413`-sized-payload message with the buffer size in MB). See [Configuration → File/object storage](./configuration.md#fileobject-storage) and [Data Flows → File/object storage upload](./data-flows.md#fileobject-storage-upload).

## Documentation gaps (confirmed absent, stated directly in the root README)

- No `.env.example` — every environment variable must be discovered from [Configuration](./configuration.md) or `server/config.js` directly.
- No `CONTRIBUTING.md` (contribution steps live in the root `README.md`'s "Contributing" section and are restated in [Extending the Service](./extending.md)).
- No `SECURITY.md` or vulnerability-reporting process.
- A root `LICENSE` file (Apache-2.0) is present and matches `server/package.json`'s `"license": "Apache-2.0"` and the README.

If you encounter an issue not listed above, it is not currently documented anywhere in this repository — please add a note here (or open an issue) once you've root-caused it, so this page stays a reliable first stop.
