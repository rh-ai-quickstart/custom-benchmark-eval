# Makefile for custom-benchmark-eval
# Cluster operations use Helm only (no oc/kubectl invoked here).

CHART_DIR    ?= chart
RELEASE_NAME ?= custom-benchmark-eval
NAMESPACE    ?= custom-benchmark-eval

.PHONY: setup dev lint test test-integration test-e2e deploy undeploy verify-deploy

setup:                      ## Install JS and Python dependencies
	pnpm install --frozen-lockfile
	uv sync

dev:                        ## Run the local stack (podman-compose)
	podman-compose -f compose.yml up --build

lint:                       ## Lint Python (ruff) and TypeScript (eslint)
	uvx ruff check .
	uvx ruff format --check .
	pnpm -C packages/ui lint

test:                       ## Run unit tests (api + ui)
	uv run pytest packages/api
	pnpm -C packages/ui test

test-integration:           ## Run integration tests (requires a running stack)
	uv run pytest tests/integration

test-e2e:                   ## Run Playwright end-to-end tests
	pnpm -C packages/ui exec playwright test --config ../../tests/e2e/playwright.config.ts

deploy:                     ## Install/upgrade the Helm release
	helm upgrade --install $(RELEASE_NAME) $(CHART_DIR) --namespace $(NAMESPACE) --create-namespace

undeploy:                   ## Uninstall the Helm release
	helm uninstall $(RELEASE_NAME) --namespace $(NAMESPACE)

verify-deploy:              ## Post-install smoke test via Helm test hooks
	helm test $(RELEASE_NAME) --namespace $(NAMESPACE)
