# End-to-end tests

Playwright E2E tests cover the core user flow: **author a benchmark -> run an
evaluation -> view the leaderboard**.

These run nightly, and in the PR E2E job when the flow needs no secrets. Set
`PLAYWRIGHT_BASE_URL` to point the suite at a running UI (defaults to
`http://localhost:5173`).
