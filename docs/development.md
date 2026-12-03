# Development

[← Home](./README.md) · Previous: [Configuration](./configuration.md) · Next: [Testing](./testing.md)

## Prerequisites

- **Node.js** matching `.nvmrc` (`24.22.1`); `server/package.json` requires `engines.node >= 24.22.1`.
- **npm** (bundled with Node).
- A reachable **Redis** instance — `report_queue.js` connects on import (`REDIS_HOST`/`REDIS_PORT`), so `npm start` will attempt a Redis connection even before you've made any request.
- For full functionality: network access to the Ingenium Core API, Search API, a file/object server, and an SMTP relay. None of these are part of this repository; without them, endpoints that call out (PDF/diff/Excel generation, email) will fail at the point of the outbound call — see [Error Handling](./error-handling.md) for how those failures surface.

## Install & run

All commands run from `server/`:

```bash
cd server
npm install
npm start
```

`npm start` runs `node index.js`. There is also a `prestart` script (`npm install`) that npm runs automatically before `start`, so a bare `npm start` will always re-run install first.

Expected console output on success:

```text
server running on port 3003
{"timestamp":"...","level":"INFO","message":"Express server running"}
```

Interactive API docs: `http://localhost:3003/api-docs`. Raw contract: `http://localhost:3003/spec/openapi.yaml`.

Health check (no auth required):

```bash
curl http://localhost:3003/api/v1/health
# {"status":"OK"}
```

## Puppeteer / Chromium

`npm install` downloads a bundled Chromium build for Puppeteer by default. To (re)install it explicitly:

```bash
npm run setup:browser
```

This runs `npx puppeteer browsers install chrome` (see the `setup:browser` script in `server/package.json`).

To use a system-installed Chromium instead (as the Docker image does — see [CI/CD](./ci-cd.md)), set both:

```bash
export PUPPETEER_SKIP_DOWNLOAD=true
export PUPPETEER_EXECUTABLE_PATH=/path/to/chromium
```

## npm scripts (`server/package.json`)

| Script | Command | Purpose |
| --- | --- | --- |
| `start` | `node index.js` | Run the server |
| `prestart` | `npm install` | Runs automatically before `start` |
| `test` | `jest` | Run the unit-test suite once |
| `test:watch` | `jest --watch` | Re-run affected tests on file change |
| `test:coverage` | `jest --coverage` | Run tests with coverage output (this is what CI runs) |
| `setup:browser` | `npx puppeteer browsers install chrome` | (Re)install Puppeteer's Chromium |

**There is no lint, format, or type-check script** configured in `server/package.json` at this time — do not assume ESLint/Prettier/TypeScript tooling exists; a few source comments reference ESLint rule suppressions (e.g. `// eslint-disable-next-line no-unused-vars` in `expressServer.js`, `/* eslint-disable no-unused-vars */` at the top of most service files) but no ESLint config or dependency is present in the repository, so these comments are currently inert.

## Local environment for realistic testing

Since most endpoints need Redis plus three external HTTP services and SMTP, useful local setups (not prescribed by the repo, but consistent with `config.js`'s defaults) include:

- Running a local Redis (`redis-server`, or a container) and leaving `REDIS_HOST`/`REDIS_PORT` at their defaults (`127.0.0.1:6379`).
- Pointing `CORE_API_URL`/`SEARCH_API_URL`/`FILE_SERVER_API_HOST` at real or mocked instances of those services.
- Setting `PUBLIC_PEM` to the public half of whatever RSA keypair your test JWTs are signed with (see [Security](./security.md)) — without it, every scoped endpoint will reject all tokens.
- Raising `LOG_LEVEL` to `trace` for maximum diagnostic output, or setting `BROWSER_DEBUG=true` to see Puppeteer/Chromium's own stdout while debugging PDF rendering.

## Debugging tips (from the code itself)

- `BROWSER_DEBUG=true` streams Chromium's own logging to the worker process's stdout (`dumpio` option in `proc_export.to_pdf`).
- `LOG_LEVEL=trace` surfaces the most verbose winston output, including scope-intersection details in `addJWTHandler` (`server/utils/jwtAuth.js`).
- PDF rendering happens in a separate, sandboxed BullMQ worker process (see [Architecture](./architecture.md#key-architectural-decision-sandboxed-bullmq-workers)) — a crash there won't necessarily show up in the same terminal/log stream as the main Express process depending on how you're running the service; check `NUM_WORKERS` and how many worker processes actually spawned.
- The queue is wiped on every process restart (`reset_queue()` in `report_queue.js`) — if you're debugging a stuck job, restarting the server will discard it rather than resume it.

Continue to [Testing](./testing.md) for how to validate changes, or [Extending the Service](./extending.md) for how to add new functionality.
