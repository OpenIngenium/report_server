# Configuration

[← Home](./README.md) · Previous: [Data Flows](./data-flows.md) · Next: [Development](./development.md)

All configuration is centralized in `server/config.js`, which reads `process.env` once at module load and exports a single `config` object imported everywhere else (`require('./config')` / `require('../../config')`, etc.). **There is no `.env` file support** in this repository (no `dotenv` dependency, no `.env.example`); values must be present in the process environment before `node index.js` starts.

## Loading & precedence

Every variable follows the same pattern: `config.X = process.env.X || <default>` (or `parseInt(...)`/boolean-coercion where the value isn't a plain string). This means:

- **Precedence:** environment variable, if set (and non-empty for string-typed values), always wins; otherwise the hardcoded default in `config.js` is used.
- **No layered config files, no CLI flags** — this is the only mechanism observed in the repository.
- Config is computed **once**, at `require` time. Changing an environment variable after the process has started has no effect without a restart.

## Fixed (non-configurable) values

These are hardcoded in `config.js` and are **not** overridable via environment variables:

| Constant | Value | Notes |
| --- | --- | --- |
| `URL_PORT` | `3003` | The port the Express server listens on (`ExpressServer.launch()`). |
| `URL_PATH` | `'http://localhost'` | Only used to compute `FULL_PATH`; not the externally-reachable base URL. |
| `BASE_VERSION` | `'v2'` | Used to compute `FULL_PATH` (`http://localhost:3003/v2`) — **not** the same as the OpenAPI contract's `/api/v1` base path, which is enforced separately by `express-openapi-validator` reading `servers[0].url` in `openapi.yaml`. |
| `OPENAPI_YAML` | `<ROOT_DIR>/api/openapi.yaml` | Passed to `ExpressServer` and to `OpenApiValidator`. |

## Environment variables

Grouped by concern; defaults and consumers are taken directly from `server/config.js` and cross-checked against `server/tests/unit/config.test.js`.

### Upstream service URLs

| Variable | Default | Consumed by |
| --- | --- | --- |
| `SEARCH_API_URL` | `http://127.0.0.1:3025/api/v1/` | `SearchService` → `search_report/excel_export.js` |
| `CORE_API_URL` | `http://127.0.0.1:8080/api/v5/` | `PDFService`, `DifferenceReportService` (via `proc_export.js`), `ExecutionService` (via `executions/excel_export.js`) |
| `FILE_SERVER_API_HOST` | `http://127.0.0.1:9000` | `process_pdf.js`/`process_diff.js` (`upload_to_file_server` PUT target) |
| `ING_SERVER` | `http://localhost` | Used to build public report URLs (`.../file_server/...`), Mustache template `url` fields (links back into the Ingenium web app), and `update_image_src`'s absolute→relative image URL rewrite |

### Authentication

| Variable | Default | Consumed by |
| --- | --- | --- |
| `PUBLIC_PEM` | `''` (empty string) | `utils/jwtAuth.js` (`addJWTHandler`) and `funcs.parse_claims` / `funcs.parse_username` — the RSA **public** key used to verify RS256 JWTs. With the default empty value, `jsonwebtoken.verify` will throw for any real token, so **every scoped endpoint effectively rejects all requests until this is set.** |

### Report generation & timeouts

| Variable | Default | Consumed by |
| --- | --- | --- |
| `REPORT_TIMEOUT` | `600000` (10 min, ms) | `request.setTimeout(...)` in `PDFController`, `DifferenceReportController`, `ExecutionController`, `SearchController` |
| `HTML_TIMEOUT` | `300000` (5 min, ms) | `proc_export.to_pdf` — `page.setContent(..., { timeout })` |
| `NUM_WORKERS` | `1` | `report_queue.js` — number of sandboxed BullMQ `Worker` processes started |
| `BROWSER_DEBUG` | `false` (must be exactly `'true'`, case-insensitive, to enable) | `proc_export.to_pdf` — Puppeteer `dumpio` option (streams Chromium logs to stdout) |
| `PUPPETEER_SKIP_DOWNLOAD` | unset | Read by Puppeteer itself (not `config.js`) — skips downloading a bundled Chromium; used by the Dockerfile |
| `PUPPETEER_EXECUTABLE_PATH` | unset | Read by Puppeteer itself — path to a system Chromium/Chrome binary; used by the Dockerfile (`/usr/bin/chromium`) |

### File/object storage

| Variable | Default | Consumed by |
| --- | --- | --- |
| `MEDIA_BUCKET` | unset (`undefined`) | `services/fileserver/file_server_client.js` — bucket/container name in the upload URL and signed resource path |
| `FILE_SERVER_ACCESS_KEY` | unset | `services/fileserver/file_server_client.js` — access key in the `AWS <key>:<signature>` header |
| `FILE_SERVER_SECRET_KEY` | unset | `services/fileserver/file_server_client.js` — HMAC-SHA1 signing key |

### Redis / queue

| Variable | Default | Consumed by |
| --- | --- | --- |
| `REDIS_HOST` | `127.0.0.1` | `report_queue.js` (Queue + Worker connections) |
| `REDIS_PORT` | `6379` | `report_queue.js` (Queue + Worker connections) |

### Email

| Variable | Default | Consumed by |
| --- | --- | --- |
| `SMTP_HOST` | `smtp.example.com` | `funcs.js` (`nodemailer.createTransport`) |
| `SMTP_HOST_PORT` | `25` | `funcs.js` (`nodemailer.createTransport`) |
| `EMAIL_DOMAIN` | derived from `SMTP_HOST` (leading `smtp.` stripped) | `funcs.js` (`send_email` sender/recipient addressing) |

### PDF branding

| Variable | Default | Consumed by |
| --- | --- | --- |
| `PDF_CUSTOM_HEADER` | `''` | `proc_export.to_pdf` — prepended **above** the existing per-document header. If the value contains `style=`, it's used as-is; otherwise it's wrapped in a default centered/7px/italic `<p>` style. |
| `PDF_CUSTOM_FOOTER` | `''` | `proc_export.to_pdf` — **replaces** the default ITAR export-control statement text (the wrapping `<div>` and trailing page-number `<p>` are always kept). Same style-wrapping behavior as the header. |
| `PDF_PROCEDURE_NOTE` | _(see `config.js`)_ | `procedure.mustache` (`{{{procedure_note}}}`) — note shown near the top of procedure PDF exports |
| `PDF_EXECUTION_NOTE` | _(see `config.js`)_ | `procedure.mustache` (`{{{execution_note}}}`) — note shown near the top of As‑Run (execution) PDF exports |

### Generated PDF retention

| Variable | Default | Consumed by |
| --- | --- | --- |
| `PDF_RETENTION_DAYS` | `14` | `services/cleanup/cleanup_pdfs.js` — generated report PDFs older than this are deleted from the file server |
| `PDF_CLEANUP_ENABLED` | `false` — must be set to exactly `'true'` (case-insensitive) to enable | `services/cleanup/cleanup_pdfs.js` — opt-in switch for the cleanup pass |

Cleanup is **opportunistic, not scheduled**: `trigger_cleanup()` is invoked (fire-and-forget) from `PDFService` and `DifferenceReportService` immediately before a report job is queued, and an in-memory guard limits it to at most **one full pass per 24 hours per process**. Failures are logged and never affect report generation.

Only objects matching `reports/<YYYY-MM-DD>/<uuid>/<filename>.pdf` in `MEDIA_BUCKET` are eligible — that prefix is written exclusively by this service. PDFs and images attached to procedures/as-runs are stored outside the `reports/` prefix and are never touched.

### Logging

| Variable | Default | Consumed by |
| --- | --- | --- |
| `LOG_LEVEL` | `debug` | `logger.js` — one of the custom levels `critical`, `error`, `warning`, `info`, `debug`, `trace` (note: `warning`, not the Winston-standard `warn`) |

### Miscellaneous

| Variable | Default | Consumed by |
| --- | --- | --- |
| `OUTPUT_DIR` | `output` | Set on `config.OUTPUT_DIR` in `config.js` and asserted in `config.test.js`, but **no other module in the repository reads `config.OUTPUT_DIR`.** Marked here as **unknown/unused** rather than guessing a purpose — it may be vestigial or reserved for a feature not present in this codebase. |

## Directories referenced but not driven by config

- `output/` (repo root) and `server/output/` — both empty in the repository; `.gitignore` excludes `server/output/*.pdf` and `server/output/*.html`, suggesting local/manual artifact drops, but no code path in `server/` writes to `config.OUTPUT_DIR` or either `output/` directory.
- `server/data/` — empty; only referenced by a coverage-exclusion glob in `jest.config.js` (`!data/**`). Purpose not documented in the repository.

## OpenAPI contract vs. `config.js`

The externally-advertised API base path comes from `openapi.yaml`'s `servers[0].url` (`http://localhost:3003/api/v1`), enforced by `express-openapi-validator`'s `apiSpecPath` option — **not** from `config.BASE_VERSION` (`'v2'`), which is only used to compute the unused-elsewhere `config.FULL_PATH` string. Do not confuse the two when reasoning about which base path is actually live.

Continue to [Development](./development.md) to see these variables applied to a local run, or [Security](./security.md) for the auth-specific implications of `PUBLIC_PEM`.
