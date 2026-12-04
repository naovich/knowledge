# Acceptance: Knowledge PDF sources (E2-US02 / E2-US03)

Run only against an isolated, loopback Knowledge instance with a disposable data directory. Each run creates synthetic source records; it never deletes or edits pre-existing data. Node.js and the project’s Playwright dependency are required. Install Playwright Chromium, or set `CHROMIUM_PATH` to an existing Chrome executable.

```sh
# With frontend :5173, API :4320 linked to the real, native S1 running on :4331:
node tests/acceptance.mjs
# For edge cases: start this fixture service separately and restart only
# the disposable Knowledge API with its S1 origin set to http://127.0.0.1:4334.
node tests/fixtures/s1-stub.mjs
# In another terminal, with the disposable frontend and API still running:
KNOWLEDGE_ACCEPTANCE_MODE=edge node tests/acceptance.mjs
```

Override `KNOWLEDGE_ORIGIN`, `KNOWLEDGE_API_ORIGIN`, `KNOWLEDGE_S1_STUB_PORT`, or `KNOWLEDGE_TEST_TIMEOUT_MS` as needed. Run both modes before release: the native mode verifies the real S1 contract, and edge mode deterministically checks empty/partial responses and transient errors without using a model provider. A source must remain downloadable byte-for-byte, and retry must keep its original identifier. Both runs use synthetic documents only.

To inspect the generated fixture: `node tests/fixtures/pdf.mjs /tmp/knowledge-fixture.pdf`.

The native acceptance also checks the synthetic Word file `fixtures/office.docx`
(created from `fixtures/office.md` with Pandoc). S1 native needs Pandoc for DOCX.
This pilot does not extract legacy binary DOC files; save them as DOCX first.
