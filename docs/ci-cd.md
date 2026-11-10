# CI/CD

[← Home](./README.md) · Previous: [Testing](./testing.md) · Next: [Security](./security.md)

This repository defines CI/CD via GitHub Actions, which runs the test/build verification described below.

## GitHub Actions (`.github/workflows/ci.yml`)

**Triggers:** `push` and `pull_request` targeting branches `devel` or `main`.
**Concurrency:** one run per `{workflow, ref}` group, with `cancel-in-progress: true` — a new push to the same branch/PR cancels the previous in-flight run.
**Permissions:** `contents: read` only.

Two sequential jobs:

### `test`

Runs on `ubuntu-latest`:

1. `actions/checkout@v5`
2. `actions/setup-node@v5` with `node-version-file: .nvmrc` (pins to `24.22.1`) and npm caching keyed on `server/package-lock.json`
3. `npm ci` (working directory: `server`)
4. `npm run test:coverage` (working directory: `server`) — this is the same `jest --coverage` run described in [Testing](./testing.md), including its 100% coverage threshold. **A coverage regression fails the workflow**, not just the test assertions themselves.

### `docker`

Runs on `ubuntu-latest`, `needs: test` (only runs if `test` succeeds):

1. `actions/checkout@v5`
2. `docker build -t ingenium-report-service:${{ github.sha }} .` — builds the image from the root `Dockerfile` but does **not** push it anywhere; this job only verifies the image builds successfully.

There is no deploy/release/publish step in this workflow — it is verification-only.

## Docker image (`Dockerfile`)

Referenced by the GitHub Actions `docker` job:

```dockerfile
FROM node:24.22.1-bookworm-slim
# installs chromium, fonts-liberation, ca-certificates
ENV PUPPETEER_SKIP_DOWNLOAD=true \
    PUPPETEER_EXECUTABLE_PATH=/usr/bin/chromium
WORKDIR /app
COPY --chown=node:node ./server/ /app/
RUN chown -R node:node /app
USER node
RUN npm ci --omit=dev
ENTRYPOINT ["node", "index.js"]
```

Notable details:
- Base image is pulled from the public Docker Hub `node` image, matching the version pinned in `.nvmrc`.
- Runs as the unprivileged `node` user (not root) — this is why `proc_export.to_pdf` launches Chromium with `--no-sandbox` (Chromium's sandbox typically requires either root or specific kernel privileges unavailable to an unprivileged container user).
- Installs system Chromium via `apt-get` and points Puppeteer at it (`PUPPETEER_SKIP_DOWNLOAD`/`PUPPETEER_EXECUTABLE_PATH`) instead of using Puppeteer's own bundled-Chromium download — see [Configuration](./configuration.md#report-generation--timeouts) and [Development](./development.md#puppeteer--chromium) for the equivalent local-dev setup.
- `npm ci --omit=dev` — no `devDependencies` (e.g. `jest`) are present in the final image; tests only run in CI, not in the container.

`.dockerignore` excludes `server/node_modules` and `server/coverage` from the build context.

## Local commands mirroring CI

```bash
cd server
npm ci
npm run test:coverage
```
```bash
docker build -t ingenium-report-service:local .
```

Continue to [Security](./security.md) for the authentication model these pipelines don't test, or [Development](./development.md) for running the service outside of CI.
