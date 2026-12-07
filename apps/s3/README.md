# Knowledge S3 local learning-plan service

This is a narrow standalone Fastify boundary around
`@knowledge/s3-learning-plan-contract`. It exposes `GET /health` and the v1
`POST /learning/contextualize` operation documented in [openapi.yaml](./openapi.yaml).

The process always binds to `127.0.0.1` (port `4333`, or
`KNOWLEDGE_S3_PORT`). Its only bundled generator is
`DeterministicMockLearningPlanGenerator`: a deterministic, explicitly synthetic
fixture that uses the requested target level and validates all source/block
references through the shared contract. It is not an AI generator and makes no
production-quality claim. The HTTP response sets `X-Knowledge-S3-Mode: mock`.
Only requests with a loopback Host and without a browser Origin are accepted;
call this service from the Knowledge server, not from the browser.

```sh
pnpm --filter @knowledge/s3 start
```

The service does not fetch upstream data, read provider configuration or keys,
accept document uploads, persist results, or register itself in the Knowledge
API/UI. Callers must supply already-prepared synthetic contract data. A future
adapter can inject another `LearningPlanGeneratorV1`; its output is rejected
unless it satisfies the same result and provenance validation.

## Inactive injectable model seam

[`src/model-adapter.ts`](./src/model-adapter.ts) provides an optional
`ModelLearningPlanGenerator` behind the existing `LearningPlanGeneratorV1`
boundary. It accepts a typed, provider-neutral `LearningPlanModelPort`; it does
not implement that port, select a provider, read configuration, or perform
network I/O. The current service entry point does not construct this adapter,
so `DeterministicMockLearningPlanGenerator` remains the only default behavior.

The adapter sends fixed planning instructions separately from an
`application/json` data envelope. Its standard JSON Schema repeats v1 limits,
pins the requested target level, closes every response object, and scopes each
allowed block ID to its source ID. Returned JSON text is byte-bounded before
parsing and is then validated by `parseLearningPlanResultV1`, including source
accounting and the required distinction between source-backed blocks and
`generated_without_source` blocks. Tests use only a synthetic in-memory model
port.

Before product use, a separate integration still needs an approved provider
port and composition-root wiring, authorization and privacy/consent decisions,
provider-side structured-output compatibility, timeouts/retries/cancellation,
quotas and cost controls, safe observability, and evaluation against authorized
prepared-source fixtures. The existing proposal review/edit flow and later
course integration also remain required. None of those concerns is enabled by
this seam.
