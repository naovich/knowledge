# Knowledge S3 local learning-plan service

This is a narrow standalone Fastify boundary around
`@knowledge/s3-learning-plan-contract`. It exposes `GET /health` and the v1
`POST /learning/contextualize` operation documented in [openapi.yaml](./openapi.yaml).
An internal revision-quiz generation route can be registered explicitly by an
embedding server; it is absent from the standalone runtime.

The process always binds to `127.0.0.1` (port `4333`, or
`KNOWLEDGE_S3_PORT`). Its default and only bundled generator is
`DeterministicMockLearningPlanGenerator`: a deterministic, explicitly synthetic
fixture that uses the requested target level and validates all source/block
references through the shared contract. It is not an AI generator and makes no
production-quality claim. The HTTP response sets `X-Knowledge-S3-Mode: mock`.
Only requests with a loopback Host and without a browser Origin are accepted;
call this service from a server, never directly from a browser.

```sh
pnpm --filter @knowledge/s3 start
```

The standalone entry point calls `buildS3Service()` without a model generator or
model opt-in. It does not fetch upstream data, read provider configuration or keys,
accept document uploads, persist results, or register itself in the Knowledge
API/UI. Callers must supply already-prepared synthetic contract data.

## Real learning-plan generation (same configuration as S2)

Real generation is off unless S3 starts with `KNOWLEDGE_S3_MODEL_MODE=1`, so a
provider key exported for S2 or other tools never turns it on by itself. With the
flag, `src/main.ts` reads the same variables as S2: `LLM_PROVIDER` (`anthropic` by
default, or `openai`, `google`, `deepseek`, `grok`/`xai`), optional `LLM_MODEL`,
and the selected provider's key (`ANTHROPIC_API_KEY`, `OPENAI_API_KEY`,
`GOOGLE_GENERATIVE_AI_API_KEY`, `DEEPSEEK_API_KEY` or `XAI_API_KEY`). A missing
key or an unknown provider then stops the start-up. S3 injects
`ModelLearningPlanGenerator` backed by the AI SDK port in
[`src/llm-provider.ts`](./src/llm-provider.ts), enables model mode and uses the
maximum 165-second deadline (a plan for a whole book takes 45 to 160 seconds). Every model request still needs the two headers
described below; the Knowledge API sends them only when started with
`KNOWLEDGE_S3_MODEL_PREVIEW=1`, and then waits 175 seconds so that S3's own
timeout is the one reported.
The port sends fixed instructions and the JSON Schema as the system message and
the untrusted request JSON as a separate user message, makes no retry, and the
returned text is validated by the adapter and the v1 contract (no mock fallback).
Slips of form whose fix claims nothing more than the model did (repeated references,
an optional notion repeating a title or citing outside its block) are repaired first. Output is
capped at 65,536 tokens with DeepSeek and 16,384 with other providers
(`LLM_MAX_OUTPUT_TOKENS` changes it); a reply
cut at that limit fails as `MODEL_RESPONSE_TRUNCATED`. A failed provider call
logs only the error class and HTTP status on stderr, never the prompt, the output
or the key.
Revision QCM can also be written by the model: start S3 with both
`KNOWLEDGE_S3_MODEL_MODE=1` and `KNOWLEDGE_S3_QUIZ_MODEL=1`, and the Knowledge API
with `KNOWLEDGE_S3_QUIZ_MODEL=1`. The model writes the stem, the choices with one
correct answer, an explanation per choice and an improvement hint from the cited
passage; S3 assigns the identifiers, shuffles the choices, tags the response
`X-Knowledge-S3-Mode: model` and still validates it with the revision_quiz v1
contract. The API refuses any quiz reply not tagged `model` in that mode, never
selects a model QCM in the adaptive session and labels it « QCM » instead of
« QCM simulé ». Open revision questions follow the same rule with
`KNOWLEDGE_S3_OPEN_QUESTION_MODEL=1` on both S3 and the API: the model writes one
question from the notion's support, which must not appear in the question; the
adaptive session keeps the local template. True/false follows it too with
`KNOWLEDGE_S3_TRUE_FALSE_MODEL=1` on both S3 and the API (it replaces the mock
in the API): S3 decides whether the statement must be true or false, the model
writes it with an explanation and the deciding sentence, and the API only
accepts a passage of the sent support and a quote taken from that passage. One
attested passage is enough, and the adaptive session never picks it.
Flashcards use `KNOWLEDGE_S3_FLASHCARD_MODEL=1` on both S3 and the API
(`POST /revision/flashcards`, model mode only, at most 12 cards per request):
only for an explicit « Flashcards uniquement » session, the model rewrites each
saved card as a question and a short expected answer; the saved text stays on
the back as the reference, and a failed batch keeps its saved cards. Written answers
(open questions and practical cases) can be corrected on request with
`KNOWLEDGE_S3_ANSWER_FEEDBACK_MODEL=1` (`POST /revision/answer-feedback`): the
model compares the saved answer with the saved reference and returns a verdict
(complete, partial, incorrect or uncertain), what is right, the errors, what is
missing and one next step, with no score. The notion page's AI tutor uses
`KNOWLEDGE_S3_TUTOR_MODEL=1` (`POST /tutor/reply`): free questions, simple
explanation, rephrasing for a level, analogies and examples, comprehension
questions, a Socratic mode, and a review of the learner's misunderstandings
ending with one recommended next step, from the notion's saved text; the conversation
stays in the browser and a reply can be added to the personal note. Course
writing a chapter's lessons uses `KNOWLEDGE_S3_CHAPTER_WRITING_MODEL=1` (sends the document passages behind its sections);
content for a notion uses `KNOWLEDGE_S3_ENRICHMENT_MODEL=1`
(`POST /notion/enrich`): examples, a revision sheet or a practical case at a
chosen level, or a lesson in one of three approaches (from zero, 80/20 with
essential / useful / further tiers, in depth), proposed for review; saved examples, lessons and cases carry an « IA »
source on the notion, and a sheet goes to the personal note. A guided exercise
(statement, 2 to 5 steps with a hint each, worked solution) is practice only: it is
never saved, and with the answer-feedback opt-in the learner's answer can be corrected
through the API's `POST /api/practice/answer-feedback`. A chapter boss uses
`KNOWLEDGE_S3_BOSS_MODEL=1` (`POST /chapter/boss`, 75 s): 5 to 10 demanding
multiple-choice questions over 1 to 12 notions of a chapter, at least 3 notions
covered when the chapter has them; the API keeps the right answers and grades. A course outline
from a topic alone uses `KNOWLEDGE_S3_TOPIC_MODEL=1` (`POST /learning/topic-preview`
in model mode, 60 s): only the topic, the objective and the level go to the provider,
every chapter is declared generated without source, and a vague topic still gets a
plan plus a « Sujet large » warning that states the reading chosen and asks one
question; the learner reviews it before adding it to the course. Every
model opt-in must be set on S3 and on the API together: the API flag alone
announces the model to the learner while S3 would refuse the requests.

## Inactive injectable model seam

[`src/model-adapter.ts`](./src/model-adapter.ts) provides an optional
`ModelLearningPlanGenerator` behind the existing `LearningPlanGeneratorV1`
boundary. It accepts a typed, provider-neutral `LearningPlanModelPort`; it does
not implement that port, select a provider, read configuration, or perform
network I/O. The current service entry point does not construct this adapter, so
`DeterministicMockLearningPlanGenerator` remains the only default behavior. There
is no provider choice, credential handling, outbound client, environment switch,
or automatic activation in this repository.

`buildS3Service` accepts an optional `modelGenerator`, but injection alone is not
enough. A composition root must also pass `modelModeEnabled: true`, and each local
server-to-server request must explicitly send both:

```http
X-Knowledge-S3-Mode: model
X-Knowledge-S3-Authorize-Source-Text: true
```

Omitting the mode preserves the mock contract. The exact authorization value is
required anew on every model request because prepared source text is included in
the model data envelope. Responses and errors are tagged `mock` or `model` with
`X-Knowledge-S3-Mode`. Invalid, unavailable, failed, cancelled, or timed-out model
attempts never fall back to mock, and mock requests never call the injected model.
The loopback Host and no-browser-Origin checks run before the service reads the
requested mode. A request rejected by either check is never accepted or routed to
a generator and is deliberately tagged `mock`, the closed default. After those
checks pass, mode selection precedes Content-Type and body parsing, so early
`400`, `413`, and `415` responses retain the effectively selected mode tag. An
invalid mode is rejected with `400` and the closed `mock` tag.

The adapter sends fixed planning instructions separately from an
`application/json` data envelope. Its standard JSON Schema repeats v1 limits,
pins the requested target level, closes every response object, and scopes each
allowed block ID to its source ID. Returned JSON text is byte-bounded before
parsing and is then validated by `parseLearningPlanResultV1`, including source
accounting and the required distinction between source-backed blocks and
`generated_without_source` blocks.

The service also applies a bounded model deadline (10 seconds by default,
configurable only from 1 ms to 165 seconds), passes an `AbortSignal` through the
generator and model port, and aborts it on timeout or when the real HTTP response
socket closes before completion (including after the JSON body has been read).
Request and result byte, field, and cardinality bounds remain those of the v1
contract.

## Optional internal revision-quiz route

`buildS3Service` can register `POST /internal/revision/quiz` only when an
embedding composition root passes `revisionQuizEnabled: true`. Registration is
not enough to generate anything: the caller must inject a
`revisionQuizGenerator`, and every request must send the exact header
`X-Knowledge-S3-Authorize-Revision-Quiz: true`. There is no bundled quiz mock,
provider adapter, environment activation, credential lookup, or fallback. A
missing condition yields an error or an absent route, never a fabricated QCM.

The body is the bounded `RevisionQuizRequestV1` assembled from a cited notion
and its prepared support. It is limited to 128 KiB at the HTTP route and then
validated by the strict contract before generator invocation. A `400` keeps the
stable issue codes, but each issue `path` is rebuilt from the contract shape: it
is cut back to the longest prefix of declared field names and in-bound indexes,
so an unknown, nested, quoted or non-data key (accessor, proxy, class instance,
`__proto__`) is reported as its approved parent (for example `$` or `$.target`)
and is never echoed. Identical projected issues are merged. Requests carrying
browser `Sec-Fetch-*` metadata are refused with `LOCAL_SERVER_REQUIRED` before
authorization, in addition to the shared loopback-Host/no-Origin guard. The injected port
receives an `AbortSignal`; generation has a 10-second default deadline, a
validated 1–30 second configuration range, and is cancelled when the response
socket closes before completion. Invalid output and generator failures are
mapped to value-free errors, with no alternate generator or learning-plan mock
fallback.

This route and its response are strictly server-to-server. The prepared response
intentionally contains `correctChoiceId`, per-choice explanations, improvement
guidance, and cited references so a trusted server can correct a later attempt.
It must never be forwarded to a browser. A future product integration must keep
that prepared object in approved server-side storage and send only the
`createRevisionQuizPromptV1` projection to the browser. The browser submission
would then return to a server, which would retrieve the prepared object and call
`correctRevisionQuizSubmissionV1`. No storage choice is made in this slice, so
the route remains internal and stateless; generation and a later correction
cannot yet be safely joined across requests.

The standalone `src/main.ts` passes neither quiz opt-in nor a quiz generator, so
the route is not registered. The existing `/learning/contextualize` behavior,
Knowledge API, and UI remain unchanged.

## Evidence and remaining work

The S3 test suite proves default mock behavior, the two independent model gates,
per-request authorization, mode tags, no cross-mode fallback, deadline abort,
request/result bounds, strict provenance validation, and local-only/browser
guards. The model tests use a fake in-memory port only; no real source document,
network, provider, key, or environment file is used.

Before product use, a separate authorized slice still needs an approved provider
port and composition-root wiring, privacy/consent and retention decisions,
provider-side structured-output compatibility, quotas and cost controls, safe
observability, operational cancellation/retry policy, and quality evaluation on
approved prepared-source fixtures. Knowledge API/UI ownership, user proposal
review/edit actions, and later course integration remain outside this service.
This route gate cannot close E3-US02 and provides no evidence of real model
quality.
