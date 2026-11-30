# custom-benchmark-eval-ui

React 19 + TypeScript + Vite frontend for the **custom-benchmark-eval** quickstart.
The UI lets users author their own benchmark and view a model leaderboard. Data is
served from the backend under `/api` (proxied to `http://localhost:8000` in dev via
Vite, and to the `api` service by nginx in the container).

## Development

```bash
pnpm install   # install dependencies (run once)
pnpm dev       # start the Vite dev server
pnpm test      # run unit tests (Vitest)
pnpm lint      # lint with ESLint
pnpm build     # type-check and build for production
```

> **Containers:** `server.watch.usePolling` is enabled in `vite.config.ts` so the
> dev server reliably detects file changes on mounted volumes and inside containers,
> where native filesystem events are often not delivered.

## Container image

Build the multi-stage image (Node build stage → UBI9 nginx runtime):

```bash
podman build -t custom-benchmark-eval-ui -f Containerfile .
```

The runtime image listens on port 8080 and runs as an arbitrary UID, making it
OpenShift-compatible out of the box.
