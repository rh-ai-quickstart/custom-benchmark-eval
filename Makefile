# Makefile for custom-benchmark-eval
# Cluster operations use Helm only (no oc/kubectl invoked here).

CHART_DIR    ?= chart
RELEASE_NAME ?= custom-benchmark-eval
NAMESPACE    ?= custom-benchmark-eval

.PHONY: setup dev lint test test-integration test-e2e deploy undeploy verify-deploy helm-lint helm-template db-upgrade

setup:                      ## Install JS and Python dependencies
	pnpm install --frozen-lockfile
	uv sync --all-packages --locked

dev:                        ## Run the local stack (podman-compose)
	podman-compose -f compose.yml up --build

db-upgrade:                 ## Initialise or upgrade the application database (works on existing installs)
	uv run python -m custom_benchmark_eval_db.upgrade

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

helm-lint:                  ## Lint the Helm chart
	helm lint $(CHART_DIR)

helm-template:              ## Render the Helm chart locally
	helm dependency update $(CHART_DIR)
	helm template $(RELEASE_NAME) $(CHART_DIR)

deploy:                     ## Install/upgrade the Helm release (sole cluster install entry point)
	helm dependency update $(CHART_DIR)
	helm upgrade --install $(RELEASE_NAME) $(CHART_DIR) --namespace $(NAMESPACE) --create-namespace --wait --timeout 20m

undeploy:                   ## Uninstall the Helm release
	helm uninstall $(RELEASE_NAME) --namespace $(NAMESPACE)

verify-deploy:              ## Post-install smoke test (Helm release status + health endpoints)
	helm status $(RELEASE_NAME) --namespace $(NAMESPACE)
	helm test $(RELEASE_NAME) --namespace $(NAMESPACE)
