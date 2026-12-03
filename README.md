# Ingenium Report Service

Asynchronous report-generation microservice for the **Ingenium** test-procedure execution platform — produces PDF, Excel, and HTML-diff reports on demand.

[![CI](https://github.com/OpenIngenium/report_server/actions/workflows/ci.yml/badge.svg)](https://github.com/OpenIngenium/report_server/actions/workflows/ci.yml)
![Node.js](https://img.shields.io/badge/node-%3E%3D24.22.1-339933?logo=node.js&logoColor=white)
![License](https://img.shields.io/badge/license-Apache%202.0-blue.svg)

## Table of Contents

- [Overview](#overview)
- [Features](#features)
- [Installation](#installation)
- [Quick Start](#quick-start)
- [Usage](#usage)
- [Configuration](#configuration)
- [Project Structure](#project-structure)
- [Development](#development)
- [Testing & CI](#testing--ci)
- [Documentation](#documentation)
- [Contributing](#contributing)
- [Security](#security)
- [License](#license)

> 📖 Looking for **how the system actually works** internally (architecture, data flows, every config variable, testing/CI/security details)? See the **[DeepWiki](docs/README.md)**. This README stays focused on "should I use this, and how do I get started."

## Overview

Ingenium Report Service is a Node.js/Express microservice that generates the reports used by the Ingenium test-procedure execution platform. It exposes a REST API — described by an [OpenAPI 3.0 contract](server/api/openapi.yaml) and validated at runtime with [`express-openapi-validator`](https://www.npmjs.com/package/express-openapi-validator) — for requesting:

- **Procedure and As‑Run (execution) PDF reports**, rendered server-side with Puppeteer/Chromium from Mustache-templated HTML built from data fetched out of the Ingenium Core API.
- **Difference reports** that diff two procedures or executions (or a mix of both) using an internal HTML-diff engine.
- **Excel exports** of execution lists and search results.

Because PDF/diff generation can take a while, report requests are accepted immediately (`202`) and processed asynchronously on a shared [BullMQ](https://docs.bullmq.io/)/Redis job queue with a configurable number of workers. The requester is notified by email when the report starts and again if it fails. A `/report_queue` endpoint lets operators inspect and abort in-flight jobs, and a `/health` endpoint supports liveness checks.

This service is intended for engineers building or operating the Ingenium platform, and is typically run alongside the Ingenium Core API, Search API, a file/object store, Redis, and an SMTP relay.

## Features

- Asynchronous PDF generation for procedures and As‑Run executions (Puppeteer + Mustache templates)
- Difference ("diff") reports between procedures/executions
- Excel exports for execution lists and search results
- Shared BullMQ/Redis report queue with configurable worker concurrency and per-job abort (`DELETE /report_queue/{job_id}`)
- Email notifications on report start/failure via SMTP
- OpenAPI 3.0 contract with request/response validation and an interactive Swagger UI
- JWT (RS256) bearer authentication with per-endpoint scopes defined in the OpenAPI security schemes
- Structured JSON logging via Winston with a configurable log level
- Jest unit-test suite with a 100% coverage threshold enforced in CI
- Docker image bundling Chromium for Puppeteer-based PDF rendering

## Installation

### Prerequisites

- **Node.js** matching the version pinned in [`.nvmrc`](.nvmrc) (`24.22.1`); `server/package.json` requires `>=24.22.1`
- **npm** (bundled with Node.js)
- A reachable **Redis** instance for the report queue (`REDIS_HOST` / `REDIS_PORT`)
- For full functionality, network access to the Ingenium Core API, Search API, a file/object server, and an SMTP relay (see [Configuration](#configuration))

### From source

```bash
git clone https://github.com/OpenIngenium/report_server.git
cd report_server/server
npm install
```

`npm start` also runs `npm install` automatically via the `prestart` script.

### Puppeteer / Chromium

Report rendering uses [Puppeteer](https://pptr.dev/). By default `npm install` downloads a bundled Chromium build. To install it explicitly (or re-install it later):

```bash
npm run setup:browser
```

The Docker image instead sets `PUPPETEER_SKIP_DOWNLOAD=true` and points Puppeteer at the system-installed `chromium` package (see [`Dockerfile`](Dockerfile)); set the same environment variables if you want local runs to use a system Chromium instead of Puppeteer's own download.

## Quick Start

```bash
cd server
npm install
npm start
```

You should see:

```text
server running on port 3003
{"timestamp":"...","level":"INFO","message":"Express server running"}
```

Open the interactive API docs:

```text
http://localhost:3003/api-docs
```

Call the health check (no authentication required):

```bash
curl http://localhost:3003/api/v1/health
# {"status":"OK"}
```

All other endpoints require a JWT bearer token (see [Configuration](#configuration) and [Usage](#usage)) and are namespaced under the `/api/v1` base path declared in [`server/api/openapi.yaml`](server/api/openapi.yaml).

## Usage

The API contract, request/response schemas, and full parameter lists live in [`server/api/openapi.yaml`](server/api/openapi.yaml) and are browsable via the Swagger UI at `/api-docs`. The main resources are:

| Method & Path | Purpose |
| --- | --- |
| `GET /api/v1/pdf/procedures/{procedure_id}/versions/{version}` | Request a procedure PDF report; emailed to the requester when ready |
| `GET /api/v1/pdf/executions/{execution_id}` | Request an As‑Run (execution) PDF report; emailed to the requester when ready |
| `GET /api/v1/difference_report` | Request a diff report between two procedures/executions |
| `GET /api/v1/executions` | Download an Excel export of executions matching a filter |
| `POST /api/v1/search_report` | Download an Excel export of search results |
| `GET /api/v1/report_queue` | List jobs currently waiting or running in the shared report queue |
| `DELETE /api/v1/report_queue/{job_id}` | Abort a waiting or running job (admins, or the user who submitted the job) |
| `GET /api/v1/health` | Service health check (no auth required) |

Report-generation endpoints (`pdf_*`, `difference_report`) respond `202 Accepted` with a `report_id` immediately; the actual PDF/diff is generated on the queue and delivered by email rather than returned in the HTTP response.

Endpoints other than `/health` require an `Authorization: Bearer <JWT>` header. The token is verified with `jsonwebtoken` (RS256) against the public key configured via `PUBLIC_PEM`, and per-endpoint scopes are enforced according to each operation's `security` block in the OpenAPI contract (an operation without one uses the top-level `security`; an operation with no security anywhere is denied). Aborting a queued job is limited to admins and the user who submitted it:

```bash
curl -H "Authorization: Bearer $TOKEN" \
  "http://localhost:3003/api/v1/executions?format=EXCEL" -o executions.xlsx
```

## Configuration

The service is configured entirely through environment variables, read in [`server/config.js`](server/config.js). There is no `.env.example` in the repository; the defaults below are development-oriented.

| Variable | Default | Description |
| --- | --- | --- |
| `SEARCH_API_URL` | `http://127.0.0.1:3025/api/v1/` | Base URL of the Ingenium Search API |
| `CORE_API_URL` | `http://127.0.0.1:8080/api/v5/` | Base URL of the Ingenium Core API |
| `FILE_SERVER_API_HOST` | `http://127.0.0.1:9000` | File/object storage endpoint (e.g. S3-compatible) |
| `ING_SERVER` | `http://localhost` | Base URL of the Ingenium web application |
| `PUBLIC_PEM` | `''` | RSA public key (PEM) used to verify incoming JWTs (RS256) |
| `OUTPUT_DIR` | `output` | Directory where generated report artifacts are written |
| `REPORT_TIMEOUT` | `600000` | Request timeout (ms) for report-generation endpoints |
| `HTML_TIMEOUT` | `300000` | Timeout (ms) for loading HTML pages during PDF rendering |
| `NUM_WORKERS` | `1` | Number of BullMQ workers processing the report queue |
| `BROWSER_DEBUG` | `false` | If `true`, streams Puppeteer/browser activity logs to stdout |
| `MEDIA_BUCKET` | _(unset)_ | Bucket/container name for report media storage |
| `FILE_SERVER_ACCESS_KEY` | _(unset)_ | Access key for the file/object server |
| `FILE_SERVER_SECRET_KEY` | _(unset)_ | Secret key for the file/object server |
| `REDIS_HOST` | `127.0.0.1` | Redis host used by the report queue |
| `REDIS_PORT` | `6379` | Redis port used by the report queue |
| `SMTP_HOST` | `smtp.example.com` | SMTP relay used for report notification emails |
| `SMTP_HOST_PORT` | `25` | SMTP relay port |
| `EMAIL_DOMAIN` | _(derived from `SMTP_HOST`)_ | Domain used for report notification sender/recipient addresses; defaults to `SMTP_HOST` with a leading `smtp.` stripped |
| `PDF_CUSTOM_HEADER` | `''` | Optional HTML/CSS line prepended above the per-document PDF header |
| `PDF_CUSTOM_FOOTER` | `''` | Optional HTML/CSS that replaces the default export-control statement in the PDF footer |
| `PDF_PROCEDURE_NOTE` | _(see `config.js`)_ | Note shown near the top of procedure PDF exports pointing readers to the live version |
| `PDF_EXECUTION_NOTE` | _(see `config.js`)_ | Note shown near the top of As‑Run (execution) PDF exports pointing readers to the live version |
| `PDF_RETENTION_DAYS` | `14` | Age (days) after which generated report PDFs are eligible for cleanup |
| `PDF_CLEANUP_ENABLED` | `false` | Set to `true` to enable the opportunistic, 24h-throttled cleanup of generated report PDFs |
| `LOG_LEVEL` | `debug` | Winston log level (`critical`, `error`, `warning`, `info`, `debug`, `trace`) |
| `PUPPETEER_SKIP_DOWNLOAD` | _(unset)_ | Set to `true` to skip Puppeteer's Chromium download and use a system browser |
| `PUPPETEER_EXECUTABLE_PATH` | _(unset)_ | Path to a system Chromium/Chrome binary (used with `PUPPETEER_SKIP_DOWNLOAD`) |

The service listens on a fixed port, `URL_PORT` (`3003`), and mounts the API under `BASE_VERSION` (`v2`) internally; the OpenAPI contract's `servers` entry — and the base path actually enforced by the request validator — is `/api/v1`, as shown in [Quick Start](#quick-start).

## Project Structure

```text
.
├── Dockerfile              # Puppeteer/Chromium-ready container image
├── .github/workflows/ci.yml # GitHub Actions: test + docker build
└── server/
    ├── api/openapi.yaml     # OpenAPI 3.0 contract (source of truth for the API)
    ├── controllers/         # Thin HTTP layer generated from the OpenAPI contract
    ├── services/            # Business logic (PDF, diff, Excel export, queue, email, fileserver client, PDF retention cleanup)
    ├── utils/                # JWT/scope auth middleware, OpenAPI request router, error messages
    ├── tests/unit/           # Jest unit tests
    ├── config.js             # Environment-driven configuration
    ├── expressServer.js      # Express app wiring, validation, routing
    └── index.js              # Process entry point
```

## Development

All development commands are run from the `server/` directory.

```bash
npm install          # install dependencies
npm start             # run the server (also runs npm install via prestart)
npm test              # run the Jest unit-test suite
npm run test:watch    # run tests in watch mode
npm run test:coverage # run tests with a coverage report
npm run setup:browser # (re)install Puppeteer's bundled Chromium
```

There is no linting, formatting, or type-checking script configured in `server/package.json` at this time.

## Testing & CI

Unit tests live in [`server/tests/unit`](server/tests/unit) and run with Jest (`npm test`). [`server/jest.config.js`](server/jest.config.js) enforces a **100% coverage threshold** (branches, functions, statements, lines) and intentionally excludes files that require live infrastructure (Puppeteer, Redis) or are covered by integration tests elsewhere — see the comments in that file for the exact list.

The GitHub Actions workflow ([`.github/workflows/ci.yml`](.github/workflows/ci.yml)) runs on pushes and pull requests targeting `devel` and `main`, and:

1. Installs dependencies with `npm ci` on the Node.js version from `.nvmrc`.
2. Runs `npm run test:coverage`.
3. Builds the Docker image (`docker build -t ingenium-report-service:<sha> .`).

## Documentation

- **[DeepWiki](docs/README.md)** — the technical knowledge base for this repository: architecture, data flows, every configuration variable, testing/CI details, security model, and how to extend the service. Start there for anything beyond "how do I run this."
- [`server/README.md`](server/README.md) — implementation notes on the generated OpenAPI-server layout (controllers/services/router).
- [`server/api/openapi.yaml`](server/api/openapi.yaml) — the authoritative API contract, browsable via Swagger UI at `/api-docs` when the server is running.

## Contributing

1. Clone the repository and create a feature/fix branch off `devel`.
2. Make your changes in `server/` and add or update tests in `server/tests/unit`.
3. Run `npm test` (or `npm run test:coverage`) and ensure the suite passes before opening a pull request.
4. Open a pull request targeting `devel`; the CI workflow must pass before merging.

There is no `CONTRIBUTING.md` in this repository at this time.

## Security

There is no `SECURITY.md` or published vulnerability-reporting process in this repository at this time. Please coordinate with the Ingenium platform team directly for security concerns.

## License

This project is licensed under the **Apache License 2.0** — see [`LICENSE`](LICENSE).