
# Ingenium Report Service — DeepWiki

This is the **technical knowledge base** for the `report_server` repository. It is written for engineers who need to understand, operate, debug, or extend the service — as opposed to the root [`README.md`](../README.md), which is the concise, public-facing "should I use this / how do I start" document.

If the README and this wiki ever appear to disagree, treat the source code as ground truth and prefer this wiki's explanations of *why*/*how*; file a correction either way.

## How this wiki is organized

| Page | Answers |
| --- | --- |
| [Project Overview](./overview.md) | What is this service, what does it do, what stack is it built on? |
| [Repository Structure](./repository-structure.md) | What lives where, and how do the pieces relate? |
| [Architecture](./architecture.md) | What are the major components, how do they depend on each other, what is the control/data flow? |
| [Core Components](./core-components.md) | Deep dive into each subsystem: Express layer, controllers, services, PDF engine, diff engine, queue/workers, email, auth. |
| [API / Public Interfaces](./api-reference.md) | Every HTTP endpoint, its contract, and the controller/service pair that implements it. |
| [Data Flows](./data-flows.md) | End-to-end walkthroughs (PDF report, diff report, Excel export, job abort, auth) with sequence diagrams. |
| [Configuration](./configuration.md) | Every environment variable, its default, and where it's consumed. |
| [Development](./development.md) | How to set up, run, and debug the service locally. |
| [Testing](./testing.md) | Jest setup, coverage policy, mocks, and how to run/extend the suite. |
| [CI/CD](./ci-cd.md) | What the GitHub Actions workflow actually does. |
| [Security](./security.md) | Authn/authz mechanism, secrets, and explicitly-observed gaps. |
| [Error Handling](./error-handling.md) | How errors propagate from upstream APIs, through services, to the HTTP response or notification email. |
| [Extending the Service](./extending.md) | How to safely add an endpoint, service, or worker. |
| [Troubleshooting](./troubleshooting.md) | Known gotchas documented directly in the code/comments. |

## Conventions used in this wiki

- **Observed implementation** — stated directly from reading the code; you can cite the file/line.
- **Strong inference** — not stated explicitly, but reasonably implied by the code (e.g., naming, comments, test expectations). Called out as such.
- **Unknown / not documented** — the repository does not answer this; we say so rather than guess.
- File paths are repository-relative (e.g. `server/config.js`) unless otherwise noted.

## Quick orientation

The service is a single Node.js/Express process (`server/index.js` → `server/expressServer.js`) that:

1. Exposes a REST API described by `server/api/openapi.yaml` (source of truth for routes, params, and per-endpoint security scopes).
2. Delegates every route to a generated **Controller → Service** pair (`server/controllers/`, `server/services/`) resolved dynamically at request time by `server/utils/openapiRouter.js`.
3. For report-generation endpoints, does the slow work (fetch data from the Ingenium Core API, render Mustache HTML, generate a PDF with Puppeteer, diff HTML, upload to a file/object store, send email) **off the request thread**, using a shared BullMQ/Redis queue (`server/services/queue/report_queue.js`) and one or more BullMQ sandboxed workers (`server/services/workers/`).

Start with [Project Overview](./overview.md), then [Architecture](./architecture.md) for the full picture.
