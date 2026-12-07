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
