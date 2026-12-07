# S3 optional-model route gate evidence

Recorded for the E3-US02 preparatory slice on 2026-12-07. This is implementation
evidence for a local route gate, not acceptance evidence for E3-US02 and not an
evaluation of model quality.

## Delivered scope

- `buildS3Service()` owns the deterministic mock and defaults to mock mode.
- Model mode requires all three conditions: an injected `modelGenerator`, the
  server option `modelModeEnabled: true`, and the exact per-request headers
  `X-Knowledge-S3-Mode: model` plus
  `X-Knowledge-S3-Authorize-Source-Text: true`.
- Every response is tagged `mock` or `model`. After local guards pass, early
  framing errors retain the selected tag. Host/Origin rejection happens before
  mode selection, stays closed, and uses the explicit `mock` default. An
  explicit model attempt never falls back to mock.
- Model execution has a 10-second default deadline, a validated 1–30 second
  configuration range, and an `AbortSignal` propagated to the model port.
- Existing HTTP byte bounds, v1 request/result validation, provenance checks,
  loopback Host restriction, and browser-Origin rejection remain active.
- `src/main.ts` injects no model and reads no model activation or credential
  setting. No provider implementation or outbound client was added.

## Reproducible verification

Run from the repository root:

```sh
pnpm --filter @knowledge/s3 typecheck
pnpm --filter @knowledge/s3 test
pnpm --filter @knowledge/s3-learning-plan-contract typecheck
pnpm --filter @knowledge/s3-learning-plan-contract test
ruby -e "require 'yaml'; YAML.safe_load(File.read('apps/s3/openapi.yaml'), aliases: false)"
git diff --check
```

Observed results:

- S3 TypeScript check: passed.
- S3 tests in this restricted runner: 34 passed, 0 failed, 1 skipped. The skipped
  case is the real TCP client-disconnection test because the sandbox rejects
  loopback `listen` with `EPERM`; it is not replaced by an emitted-event mock.
- Shared contract TypeScript check: passed.
- Shared contract tests: 13 passed, 0 failed, 0 cancelled.
- OpenAPI YAML parse: passed.
- Git whitespace/error check: passed.
- The available runner used Node 22.23.2 and emitted the workspace's expected
  engine warning because packages declare Node 24 or newer; no check failed due
  to that warning.

The tests use only synthetic request text and an in-memory fake model. They cover
default mock behavior, injection without opt-in, opt-in without authorization,
authorization without injection, successful fake-model routing, response mode
tags (including selected-model `400`/`413`/`415`), no fallback after model
failure, timeout abort, invalid modes/deadlines, bounded framing and errors,
strict result/provenance validation, and closed local-only/no-browser guards. The
suite contains a real HTTP socket-disconnection test for runners that permit
loopback listeners.

## Explicit non-evidence and next steps

This slice supplies no evidence for provider connectivity, real-document safety,
output usefulness, factuality, pedagogy, latency, cost, or production reliability.
It does not modify or validate Knowledge API/UI behavior.

A later separately authorized slice must decide and implement provider selection,
credentials, outbound transport, deployment composition, consent/privacy and
retention policy, approved-fixture evaluation, quotas/cost controls, safe
observability, and operational retry/cancellation behavior. Knowledge API/UI must
own any future server-to-server call and user-facing proposal review/edit flow;
the browser must never call raw S3. Those steps are required before considering
E3-US02 complete.
