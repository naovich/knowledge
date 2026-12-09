# S3 learning plan contract

This package is a standalone, data-only boundary for a future S3 adapter. It does not expose an HTTP route, call a model or provider, perform network I/O, persist data, render a plan, or integrate a plan into Knowledge.

It narrows the `learning_plan` part of the S3 backlog for E3-US02/E3-US03 without claiming either product story complete.

## Version and exports

- npm package: `@knowledge/s3-learning-plan-contract` (`0.1.0`, private workspace package)
- wire contract: `contractVersion: "1"`
- entry point: `src/index.ts`
- runtime entry points: `parseLearningPlanRequestV1`, `parseLearningPlanResultV1`, and `generateLearningPlanV1`

Changing a required field, discriminator, meaning, or validation invariant requires a new wire version. Additive warning codes or limits should also be reviewed as compatibility changes rather than silently altered.

## Contract shape

A v1 request carries an explicit target level and one to sixteen prepared sources (or none, for a topic-only request; see below). Source identity is two-dimensional: a block is identified only by the pair `(sourceId, blockId)`. Block IDs therefore do not become global citations by accident.

```ts
{
  contractVersion: "1",
  task: "learning_plan",
  targetLevel: "beginner" | "intermediate" | "advanced" | "expert",
  topic?: string,
  objective?: string,
  sources: [{
    sourceId: string,
    blocks: [{ blockId: string, text: string }],
    semanticAnalysis?: {
      summary?: { text: string, sourceBlockIds: string[] },
      keyIdeas?: Array<{ text: string, sourceBlockIds: string[] }>,
      conceptCandidates?: Array<{
        label: string,
        definition?: string,
        sourceBlockIds: string[]
      }>
    }
  }]
}
```

### Topic-only requests (E3-US01)

The v1 source-based contract is unchanged: at least one source is required, even
if the caller provides a topic. For a read-only local mock topic preview,
`TopicLearningPlanRequestV2` and `TopicLearningPlanResultV2` identify themselves with
`contractVersion: "2"` on the separate `/learning/topic-preview` route. Topic and
objective are required; `sources` must be empty. Result validation rejects source
provenance, source-scoped warnings, unusable-source entries and version mismatches.
There is no v2 model mode or course integration.

The optional semantic fields are the deliberately small S2 seam required by the S3 backlog. Their block references must resolve inside the containing source. The package does not call S2 and does not assume that semantic analysis is available for every prepared source.

The result repeats the target level, contains a module/block hierarchy, and makes provenance mandatory for every plan block. Provenance is a closed discriminated union:

```ts
type Provenance =
  | {
      kind: "source",
      references: [{ sourceId: string, blockIds: string[] }]
    }
  | {
      kind: "generated",
      disclosure: "generated_without_source"
    }
```

`source` provenance can contain only opaque source/block identities. It cannot contain a URL, quote, display label, or free-form citation supplied by a generator. `generated` provenance cannot contain references. A consumer must render source affordances only after `parseLearningPlanResultV1` succeeds, then resolve display text from its own trusted source store using the validated IDs.

The result also has required `warnings` and `unusableSources` arrays. Every requested source must be exactly one of:

1. cited by at least one plan block;
2. listed once in `unusableSources`; or
3. covered by a source-scoped `SOURCE_UNUSED` warning.

An empty prepared source must be reported as unusable. A cited source cannot simultaneously be unusable or unused.
`SOURCE_PARTIAL` is valid only for a cited source, `SOURCE_UNUSABLE` only for a source in
`unusableSources`, and `SOURCE_UNUSED` only for the unused classification. A source may
have at most one `SOURCE_UNUSED` warning.

### Optional generated notions (E3-US03, additive)

A plan block may carry an optional `notions` array. This is an **additive, backward-compatible
change to wire version `1`**: every payload without the field keeps its meaning and stays valid,
and no existing field, discriminator or invariant changed. Consumers that ignore the field are
unaffected.

```ts
type GeneratedNotion = {
  notionId: string;            // opaque ID, unique across the whole plan
  label: string;               // 1..title-limit characters
  definition?: string;         // 1..semanticText-limit characters
  references: [{ sourceId: string, blockIds: string[] }]; // at least one
};
```

Validation enforces, in addition to the usual ID, string and unknown-field rules:

- `notions` is either absent or holds 1 to `notionsPerBlock` entries; a plan holds at most `notionsPerPlan`;
- notions are allowed only on blocks with `source` provenance (`NOTION_WITHOUT_SOURCE`), so the
  sourceless topic-only contract (`2`) can never carry them;
- every notion reference must resolve in the validated request (`UNKNOWN_SOURCE`, `UNKNOWN_BLOCK`)
  **and** every cited `(sourceId, blockId)` must already be cited by the enclosing block's
  provenance (`NOTION_REFERENCE_OUTSIDE_BLOCK`). Notions therefore never change source accounting;
- a label may not merely repeat the block or module title after Unicode/case/whitespace folding
  (`NOTION_LABEL_IS_TITLE`), and labels are unique within a block (`DUPLICATE_NOTION`).

These rules make a notion a source-bound proposal, never a title-derived placeholder. The contract
still does not persist anything: adopting a notion into a course is a separate, explicitly
confirmed integration step (the Knowledge API's S3 apply route does **not** create notions).

Current read-only use (first E3-US03 slice): the S3 model adapter's strict output schema offers
`notions` only on the source-provenance block variant, and the result is still validated here. The
authenticated model preview API exposes them as `suggestedNotions` (label, optional definition and
the exact cited passages resolved through trusted prepared snapshots); the web preview shows them
labelled "Notions suggérées (non adoptées)" and includes them in its text export. Preview reports
keep only their label and definition (no references or source text) inside the fingerprinted content.
The mock preview and the mock apply path never show or create notions.

## Runtime guarantees

Validation rejects:

- unknown contract fields and wrong discriminators or versions;
- a result whose target level differs from its request;
- duplicate source, source-block, module, or plan-block IDs;
- unknown sources, unknown blocks, and blocks referenced under the wrong source;
- S2 summary, key-idea or concept references that escape their containing source;
- fake citation-shaped fields such as generator-provided URLs or quotes;
- missing or conflicting source accounting;
- untrimmed, malformed or control-character-bearing strings;
- oversized payloads, collections, strings, modules, blocks and reference lists;
- accessors, hidden or symbol properties, `toJSON`, proxies, class instances and custom prototypes;
- excessive plain-data nesting, node counts and container widths before schema traversal.

The exported limits are part of the v1 boundary in `learningPlanLimitsV1`. Validation is synchronous and has no external side effects.
Each parse function first copies its input into a byte-bounded, plain JSON-data snapshot and
returns that detached snapshot. `generateLearningPlanV1` retains a private authoritative
request snapshot and gives the injected generator a different copy, so caller or generator
mutation cannot rewrite the request evidence used to validate provenance and consistency.

## Future adapter integration

The adapter should map already-authorized S1/S2 data into `LearningPlanRequestV1`, preserving stable Knowledge source IDs and S1 block IDs. It should then inject an implementation of `LearningPlanGeneratorV1`:

```ts
const result = await generateLearningPlanV1(generator, candidateRequest);
```

`generateLearningPlanV1` validates the request before invoking the generator and validates the generator's `unknown` output against that exact request before returning it. Provider selection, consent, timeouts, retries, cost controls, logging, and network behavior belong to the future adapter—not this package.

After validation, a future Knowledge integration may map the proposal into its review UI. It must still keep user validation and course integration separate; this contract is a proposal boundary, not a persistence command.

## Work still required

- define the actual S3 HTTP/OpenAPI adapter and its error mapping;
- map the final S1 prepared-document and S2 semantic-analysis contracts into this request;
- implement and configure a generator behind the injected interface;
- define authorization, privacy/consent, quotas, observability, timeout and retry behavior;
- build proposal rendering that resolves validated IDs through trusted Knowledge data;
- design user review/edit/retry and E3-US03 integration of modules, chapters, sections, tags and links;
- wire explicit, confirmed adoption of the optional source-bound `notions` (validated here and shown
  read-only in the model preview, but not adopted or persisted by any API path);
- add adapter-level contract and acceptance tests without replacing these pure synthetic tests.

No live source, user data, environment variable, secret, external provider, application route, workflow or UI is used by this package or its tests.
