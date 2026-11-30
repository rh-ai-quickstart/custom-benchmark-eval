# Integration tests

Integration tests exercise the API together with the database and other
in-cluster services on a [Kind](https://kind.sigs.k8s.io/) cluster.

These run **post-deploy** (after the Helm chart is installed), driven by the
`rh-qs-test-suite` workflow — not as part of the fast PR unit checks.
