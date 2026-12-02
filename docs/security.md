# Security

[← Home](./README.md) · Previous: [CI/CD](./ci-cd.md) · Next: [Error Handling](./error-handling.md)

This page describes security-relevant mechanisms **as implemented**. It does not assert that the service is secure overall — only what exists, and what is observably absent.

## Authentication: JWT bearer tokens (RS256)

Implemented in `addJWTHandler(apiSpec)` (`server/utils/jwtAuth.js`, unit-tested in `tests/unit/jwtAuth.test.js`). `ExpressServer` installs it as `addJWTHandler(this.schema)`, after `OpenApiValidator` and before `openapiRouter()`:

1. Requests that are not an API operation (no `request.openapi.schema`, i.e. outside the contract's `/api/v1` base path) are passed on with `next()`; they end at the 404 handler.
2. Reads the operation's `security` (populated per-route by `express-openapi-validator` from `openapi.yaml`). **If the operation has no `security` block, the top-level `security` of `openapi.yaml` is used** (`bearerAuth: [basic]`).
3. **Deny by default:** if there is no `bearerAuth` entry in either place → `401 "Endpoint has no security definition"` (logged as a warning).
4. **If the `bearerAuth` scope list is empty (as declared for `/health`, `bearerAuth: []`), authentication is skipped entirely** — `next()` is called without reading the `Authorization` header at all. This explicit empty list is the only way to make an operation public.
5. Otherwise, requires a header matching `Bearer <token>` (case-insensitive `bearer` prefix check); missing/malformed header → `401 "JWT token was not provided"`.
6. Verifies the token: `jwt.verify(key, config.public_pem, { algorithms: ['RS256'] })`. A verification failure (bad signature, expired, malformed) → `401 "Invalid JWT token"` with the underlying error's `toString()` in `details`.
7. On success, reads `decoded.scopes` (an array of either plain scope-name strings or `{ scope: name }` objects; a missing claim counts as no scopes) via `scope_names(claims)`, and computes the intersection with the required scopes. Empty intersection → `403 "user does not have the permission"`. Non-empty → `next()`.

**Every endpoint except `/health` declares `bearerAuth: [basic]`** in `openapi.yaml`. `tests/unit/jwtAuth.test.js` checks the real contract: `health_get` is the only public operation, and every other operation requires at least one scope.

### Key management

- Only the **public** half of the signing keypair is configured here (`PUBLIC_PEM`), for verification only. This service never issues tokens — token issuance is out of scope for this repository (presumably handled by the Ingenium Core platform, but that is not documented here — **unknown/not documented**).
- `PUBLIC_PEM` defaults to `''` (empty string). `jsonwebtoken.verify` with an empty key will fail signature verification for any real RS256 token, so **in a default/unconfigured deployment, every scoped endpoint rejects all requests with 401** until an operator sets `PUBLIC_PEM`.
- `funcs.parse_claims` performs the same `jwt.verify` (independently — not shared code with `addJWTHandler`) to read the token claims inside services. `funcs.parse_username` uses it to extract the `username` claim for logging and email addressing (`${username}@${config.EMAIL_DOMAIN}` in `funcs.send_email`).

## Authorization: scopes

Scope enforcement is coarse and declarative — it lives in `openapi.yaml`'s `security` blocks. The one resource-level rule is on the report queue: `DELETE /report_queue/{job_id}` requires `basic`, and `ReportQueueService.kill_job` then allows the abort only for callers with the `admin` scope or for the user who submitted the job (`job.data.user_name` equals the caller's `username`, both non-empty); anyone else gets `403`. Otherwise, any caller with a valid token and the `basic` scope can request a PDF/diff/Excel export for *any* `procedure_id`/`execution_id`, subject only to whatever the upstream Core/Search API itself enforces (which this repository does not implement or control).

## CORS

`server/expressServer.js` calls `this.app.use(cors())` with **no configuration** — the `cors` package's default behavior is to reflect `Access-Control-Allow-Origin: *` for any origin. There is no allow-list of origins anywhere in this repository.

## Transport security

Nothing in this repository terminates TLS — `ExpressServer` listens with plain `http` (via `app.listen`). Any TLS termination (e.g. a reverse proxy) is external to this codebase and not documented here.

The `nodemailer` transport (`funcs.js`) is configured with `tls: { rejectUnauthorized: false }` — i.e. it will not reject an SMTP server presenting an invalid/self-signed/mismatched TLS certificate. This is an observed weakening of certificate validation for the outbound email connection specifically.

## Secrets handling

All secrets (`PUBLIC_PEM`, `FILE_SERVER_ACCESS_KEY`, `FILE_SERVER_SECRET_KEY`) are read from plain environment variables in `config.js` — there is no integration with a secrets manager, vault, or encrypted-at-rest store in this repository. How these variables are actually populated in deployment (e.g. Kubernetes secrets) is external to this codebase and not documented here.

## Object-storage request signing

`process_pdf.js`/`process_diff.js` build their own AWS-Signature-Version-2-style `Authorization: AWS <key>:<signature>` header via `crypto.createHmac('sha1', secretKey)` (see [Data Flows → File/object storage upload](./data-flows.md#fileobject-storage-upload)). This is a legacy signing scheme (SigV2, HMAC-SHA1) rather than the more modern SigV4; it is hand-implemented rather than using the AWS SDK or a MinIO client library. No claim is made here about the cryptographic adequacy of this scheme — it is documented as observed implementation only.

## Input validation

Request-shape validation (types, required fields, enums, path/query parameter formats) is delegated to `express-openapi-validator` against `openapi.yaml` — this happens **before** any controller/service code runs, and rejects non-conforming requests automatically. Beyond that contract-level validation, individual services perform minimal additional validation: e.g. `DifferenceReportService.get_difference_report` checks that `base_version`/`target_version` are present when the corresponding type is `PROCEDURE`, but does not otherwise validate that referenced `procedure_id`/`execution_id` values exist before kicking off the async HTML-fetch (a nonexistent ID surfaces as an upstream Core-API error later, handled per [Error Handling](./error-handling.md)).

## Logging of sensitive data

`Controller.handleRequest` logs the resolved `user_name` (from the JWT) alongside every operation at `debug` level (`server/controllers/Controller.js`). The raw JWT/`Authorization` header itself is not logged by this code path. `logger.js`'s JSON formatter will serialize whatever metadata object is passed to a log call, so any code that logs a raw error object containing upstream response bodies (e.g. `funcs.transform_axios_error`'s `details`, which can include a stack trace) may end up in log output — this is standard `error.stack` logging, not a distinct sensitive-data leak, but worth knowing if upstream error bodies ever contain sensitive content.

## What is explicitly absent (observed, not invented)

- No rate limiting.
- No request-size limiting beyond Express/`body-parser` defaults (no custom `limit` option is set on `body-parser`/`express.json`).
- No CSRF protection (not applicable to a pure bearer-token JSON/binary API, but noted since `cookie-parser` is installed and unused for anything security-relevant that's visible in this repository).
- No `SECURITY.md` or documented vulnerability-reporting process (confirmed absent; the root `README.md` states this directly).
- No dependency-vulnerability scanning step in either CI pipeline.

Continue to [Error Handling](./error-handling.md) for how auth/validation failures propagate to the client, or [Configuration](./configuration.md) for the exact environment variables referenced above.
