import assert from 'node:assert/strict';
import http from 'node:http';
import test from 'node:test';
import {
  parseRevisionQuizRequestV1,
  revisionQuizContractVersion,
  revisionQuizLimitsV1,
  type PreparedRevisionQuizQuestionV1,
  type RevisionQuizRequestV1,
} from '../../s3/src/revision-quiz.ts';
import { buildS3Service } from '../../s3/src/server.ts';
import {
  makeLoopbackS3RevisionQuizTransport,
  maximumS3RevisionQuizDeadlineMs,
  s3RevisionQuizAuthorizationHeader,
  s3RevisionQuizAuthorizationValue,
  s3RevisionQuizLoopbackHost,
  s3RevisionQuizRoute,
  S3RevisionQuizTransportError,
} from '../src/s3-revision-quiz-transport.ts';

type FixtureServer = Readonly<{
  port: number;
  close(): Promise<void>;
}>;

async function startFixtureServer(
  handler: http.RequestListener,
): Promise<FixtureServer> {
  const server = http.createServer(handler);
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, s3RevisionQuizLoopbackHost, () => {
      server.removeListener('error', reject);
      resolve();
    });
  });

  const address = server.address();
  if (!address || typeof address === 'string') {
    server.close();
    throw new Error('Expected an IPv4 ephemeral port.');
  }

  return {
    port: address.port,
    close: () =>
      new Promise<void>((resolve, reject) => {
        server.closeAllConnections();
        server.close(error => (error ? reject(error) : resolve()));
      }),
  };
}

function readRequestBody(req: http.IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    req.on('data', (chunk: Buffer) => chunks.push(chunk));
    req.on('error', reject);
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
  });
}

function makeValidRequest(): RevisionQuizRequestV1 {
  return parseRevisionQuizRequestV1({
    contractVersion: revisionQuizContractVersion,
    task: 'revision_quiz_single_choice',
    target: {
      notionId: 'notion:http-caching',
      label: 'HTTP Caching',
    },
    support: [
      {
        sourceId: 'source-1',
        blocks: [
          {
            blockId: 'block-1',
            text: 'Cache-Control: max-age specifies the maximum time a response is considered fresh.',
          },
          {
            blockId: 'block-2',
            text: 'ETag enables conditional validation using If-None-Match.',
          },
        ],
      },
    ],
  });
}

function makeValidPreparedResponse(
  request: RevisionQuizRequestV1,
): PreparedRevisionQuizQuestionV1 {
  return {
    contractVersion: revisionQuizContractVersion,
    kind: 'revision_quiz_single_choice',
    questionId: 'question-1',
    targetNotionId: request.target.notionId,
    stem: 'Which header enables conditional cache validation?',
    choices: [
      { choiceId: 'c1', text: 'ETag' },
      { choiceId: 'c2', text: 'Content-Length' },
      { choiceId: 'c3', text: 'User-Agent' },
    ],
    correctChoiceId: 'c1',
    choiceExplanations: [
      { choiceId: 'c1', explanation: 'ETag identifies a resource version for If-None-Match.' },
      { choiceId: 'c2', explanation: 'Content-Length specifies the payload byte size.' },
      { choiceId: 'c3', explanation: 'User-Agent identifies the client software.' },
    ],
    improvementHint: 'Review conditional HTTP request headers.',
    references: [
      {
        sourceId: 'source-1',
        blockIds: ['block-2'],
      },
    ],
  };
}

test('instantiation rejects invalid ports and deadlines', () => {
  for (const badPort of [0, -1, 65_536, 1.5, Number.NaN, Number.POSITIVE_INFINITY]) {
    assert.throws(
      () => makeLoopbackS3RevisionQuizTransport({ port: badPort, deadlineMs: 5_000 }),
      RangeError,
    );
  }

  for (const badDeadline of [
    0,
    -100,
    maximumS3RevisionQuizDeadlineMs + 1,
    10.5,
    Number.NaN,
    Number.POSITIVE_INFINITY,
  ]) {
    assert.throws(
      () => makeLoopbackS3RevisionQuizTransport({ port: 4000, deadlineMs: badDeadline }),
      RangeError,
    );
  }

  assert.doesNotThrow(() =>
    makeLoopbackS3RevisionQuizTransport({ port: 1, deadlineMs: 1 }),
  );
  assert.doesNotThrow(() =>
    makeLoopbackS3RevisionQuizTransport({ port: 65_535, deadlineMs: maximumS3RevisionQuizDeadlineMs }),
  );
});

test('posts authorized JSON to POST /internal/revision/quiz and returns validated mapped shape', async (t) => {
  const request = makeValidRequest();
  const expectedResponse = makeValidPreparedResponse(request);

  let observedMethod: string | undefined;
  let observedUrl: string | undefined;
  let observedAuthHeader: string | string[] | undefined;
  let observedContentType: string | string[] | undefined;
  let observedAccept: string | string[] | undefined;
  let observedBody: unknown;

  const fixture = await startFixtureServer(async (req, res) => {
    observedMethod = req.method;
    observedUrl = req.url;
    observedAuthHeader = req.headers[s3RevisionQuizAuthorizationHeader];
    observedContentType = req.headers['content-type'];
    observedAccept = req.headers.accept;
    observedBody = JSON.parse(await readRequestBody(req));

    res.writeHead(200, { 'content-type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify(expectedResponse));
  });
  t.after(() => fixture.close());

  const transport = makeLoopbackS3RevisionQuizTransport({
    port: fixture.port,
    deadlineMs: 2_000,
  });

  const result = await transport.generate(request);

  assert.equal(observedMethod, 'POST');
  assert.equal(observedUrl, s3RevisionQuizRoute);
  assert.equal(observedAuthHeader, s3RevisionQuizAuthorizationValue);
  assert.equal(observedContentType, 'application/json');
  assert.equal(observedAccept, 'application/json');
  assert.deepEqual(observedBody, request);
  assert.deepEqual(result, expectedResponse);
});

test('rejects wrong targetNotionId before return', async (t) => {
  const request = makeValidRequest();
  const wrongTargetResponse: PreparedRevisionQuizQuestionV1 = {
    ...makeValidPreparedResponse(request),
    targetNotionId: 'notion:different-target',
  };

  const fixture = await startFixtureServer(async (req, res) => {
    await readRequestBody(req);
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify(wrongTargetResponse));
  });
  t.after(() => fixture.close());

  const transport = makeLoopbackS3RevisionQuizTransport({
    port: fixture.port,
    deadlineMs: 2_000,
  });

  await assert.rejects(
    () => transport.generate(request),
    (error: unknown) =>
      error instanceof S3RevisionQuizTransportError &&
      error.code === 'PROVENANCE_MISMATCH' &&
      !error.message.includes('notion:different-target'),
  );
});

test('rejects unknown reference source or block before return', async (t) => {
  const request = makeValidRequest();
  let responsePayload: PreparedRevisionQuizQuestionV1 = {
    ...makeValidPreparedResponse(request),
    references: [{ sourceId: 'source-unknown', blockIds: ['block-1'] }],
  };

  const fixture = await startFixtureServer(async (req, res) => {
    await readRequestBody(req);
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify(responsePayload));
  });
  t.after(() => fixture.close());

  const transport = makeLoopbackS3RevisionQuizTransport({
    port: fixture.port,
    deadlineMs: 2_000,
  });

  await assert.rejects(
    () => transport.generate(request),
    (error: unknown) =>
      error instanceof S3RevisionQuizTransportError &&
      error.code === 'PROVENANCE_MISMATCH' &&
      !error.message.includes('source-unknown'),
  );

  responsePayload = {
    ...makeValidPreparedResponse(request),
    references: [{ sourceId: 'source-1', blockIds: ['block-uncited'] }],
  };

  await assert.rejects(
    () => transport.generate(request),
    (error: unknown) =>
      error instanceof S3RevisionQuizTransportError &&
      error.code === 'PROVENANCE_MISMATCH' &&
      !error.message.includes('block-uncited'),
  );
});

test('rejects 302 redirects and never follows the Location target', async (t) => {
  const request = makeValidRequest();
  let redirectTargetHits = 0;

  const targetFixture = await startFixtureServer((_req, res) => {
    redirectTargetHits += 1;
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify(makeValidPreparedResponse(request)));
  });
  t.after(() => targetFixture.close());

  const redirectFixture = await startFixtureServer(async (req, res) => {
    await readRequestBody(req);
    res.writeHead(302, {
      location: `http://${s3RevisionQuizLoopbackHost}:${targetFixture.port}${s3RevisionQuizRoute}`,
    });
    res.end('redirecting');
  });
  t.after(() => redirectFixture.close());

  const transport = makeLoopbackS3RevisionQuizTransport({
    port: redirectFixture.port,
    deadlineMs: 2_000,
  });

  await assert.rejects(
    () => transport.generate(request),
    (error: unknown) =>
      error instanceof S3RevisionQuizTransportError &&
      error.code === 'REDIRECT_REJECTED',
  );
  assert.equal(redirectTargetHits, 0);
});

test('fails closed on HTTP error status without leaking untrusted response text', async (t) => {
  const request = makeValidRequest();
  const secretLeak = 'UNTRUSTED_INTERNAL_STACK_TRACE_SECRET';

  const fixture = await startFixtureServer(async (req, res) => {
    await readRequestBody(req);
    res.writeHead(500, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ detail: secretLeak }));
  });
  t.after(() => fixture.close());

  const transport = makeLoopbackS3RevisionQuizTransport({
    port: fixture.port,
    deadlineMs: 2_000,
  });

  await assert.rejects(
    () => transport.generate(request),
    (error: unknown) =>
      error instanceof S3RevisionQuizTransportError &&
      error.code === 'HTTP_ERROR' &&
      !error.message.includes(secretLeak),
  );
});

test('rejects invalid JSON, non-JSON content-type, and oversized bodies', async (t) => {
  const request = makeValidRequest();
  const untrustedPayload = 'NOT_JSON_UNTRUSTED_BODY_TOKEN';

  let mode: 'invalid-json' | 'non-json-type' | 'content-length-too-large' | 'stream-too-large' =
    'invalid-json';

  const fixture = await startFixtureServer(async (req, res) => {
    await readRequestBody(req);
    if (mode === 'invalid-json') {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(`{${untrustedPayload}`);
      return;
    }
    if (mode === 'non-json-type') {
      res.writeHead(200, { 'content-type': 'text/plain' });
      res.end(JSON.stringify(makeValidPreparedResponse(request)));
      return;
    }
    if (mode === 'content-length-too-large') {
      res.writeHead(200, {
        'content-type': 'application/json',
        'content-length': String(revisionQuizLimitsV1.resultBytes + 1),
      });
      res.end();
      return;
    }
    res.writeHead(200, { 'content-type': 'application/json' });
    const half = Buffer.alloc(revisionQuizLimitsV1.resultBytes / 2 + 16, 0x20);
    res.write(half);
    res.end(half);
  });
  t.after(() => fixture.close());

  const transport = makeLoopbackS3RevisionQuizTransport({
    port: fixture.port,
    deadlineMs: 2_000,
  });

  await assert.rejects(
    () => transport.generate(request),
    (error: unknown) =>
      error instanceof S3RevisionQuizTransportError &&
      error.code === 'INVALID_RESPONSE' &&
      !error.message.includes(untrustedPayload),
  );

  mode = 'non-json-type';
  await assert.rejects(
    () => transport.generate(request),
    (error: unknown) =>
      error instanceof S3RevisionQuizTransportError &&
      error.code === 'INVALID_RESPONSE',
  );

  mode = 'content-length-too-large';
  await assert.rejects(
    () => transport.generate(request),
    (error: unknown) =>
      error instanceof S3RevisionQuizTransportError &&
      error.code === 'RESPONSE_TOO_LARGE',
  );

  mode = 'stream-too-large';
  await assert.rejects(
    () => transport.generate(request),
    (error: unknown) =>
      error instanceof S3RevisionQuizTransportError &&
      error.code === 'RESPONSE_TOO_LARGE',
  );
});

test('enforces total deadline across trickling response body and cleans up on timeout', async (t) => {
  const request = makeValidRequest();
  const payload = JSON.stringify(makeValidPreparedResponse(request));
  const timers = new Set<ReturnType<typeof setTimeout>>();

  t.after(() => {
    for (const timer of timers) clearTimeout(timer);
    timers.clear();
  });

  let mode: 'trickle-past-deadline' | 'trickle-within-deadline' = 'trickle-past-deadline';

  const fixture = await startFixtureServer(async (req, res) => {
    await readRequestBody(req);
    res.writeHead(200, { 'content-type': 'application/json' });

    const midpoint = Math.floor(payload.length / 2);
    res.write(payload.slice(0, midpoint));

    const delayMs = mode === 'trickle-past-deadline' ? 400 : 25;
    const timer = setTimeout(() => {
      timers.delete(timer);
      if (!res.destroyed) {
        res.end(payload.slice(midpoint));
      }
    }, delayMs);
    timers.add(timer);

    res.on('close', () => {
      clearTimeout(timer);
      timers.delete(timer);
    });
  });
  t.after(() => fixture.close());

  const transport = makeLoopbackS3RevisionQuizTransport({
    port: fixture.port,
    deadlineMs: 80,
  });

  await assert.rejects(
    () => transport.generate(request),
    (error: unknown) =>
      error instanceof S3RevisionQuizTransportError &&
      error.code === 'TIMEOUT',
  );

  mode = 'trickle-within-deadline';
  // This companion assertion checks a valid split response, not sub-80 ms
  // scheduler performance while the remaining integration suites run.
  const tolerantTransport = makeLoopbackS3RevisionQuizTransport({
    port: fixture.port,
    deadlineMs: 1_000,
  });
  const result = await tolerantTransport.generate(request);
  assert.equal(result.questionId, 'question-1');
});

test('supports caller cancellation and fails closed when loopback port is unreachable', async (t) => {
  const request = makeValidRequest();
  const timers = new Set<ReturnType<typeof setTimeout>>();

  t.after(() => {
    for (const timer of timers) clearTimeout(timer);
    timers.clear();
  });

  const fixture = await startFixtureServer(async (req, res) => {
    await readRequestBody(req);
    const timer = setTimeout(() => {
      timers.delete(timer);
      if (!res.destroyed) {
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify(makeValidPreparedResponse(request)));
      }
    }, 500);
    timers.add(timer);
    res.on('close', () => {
      clearTimeout(timer);
      timers.delete(timer);
    });
  });
  t.after(() => fixture.close());

  const transport = makeLoopbackS3RevisionQuizTransport({
    port: fixture.port,
    deadlineMs: 2_000,
  });

  const controller = new AbortController();
  const cancelTimer = setTimeout(() => controller.abort(), 30);
  timers.add(cancelTimer);

  await assert.rejects(
    () => transport.generate(request, controller.signal),
    (error: unknown) =>
      error instanceof S3RevisionQuizTransportError &&
      error.code === 'CANCELLED',
  );

  const closedFixture = await startFixtureServer((_req, res) => res.end());
  const closedPort = closedFixture.port;
  await closedFixture.close();

  const unreachableTransport = makeLoopbackS3RevisionQuizTransport({
    port: closedPort,
    deadlineMs: 1_000,
  });

  await assert.rejects(
    () => unreachableTransport.generate(request),
    (error: unknown) =>
      error instanceof S3RevisionQuizTransportError &&
      error.code === 'UNAVAILABLE',
  );
});

test('uses the real S3 HTTP handler with only an explicitly injected fake', async t => {
  const request = makeValidRequest();
  const expected = makeValidPreparedResponse(request);
  let generated = 0;
  const s3 = buildS3Service({ revisionQuizEnabled: true, revisionQuizGenerator: {
    async generate(received) {
      generated++;
      assert.deepEqual(received, request);
      return expected;
    },
  } });
  t.after(() => s3.close());
  const address = await s3.listen({ host: '127.0.0.1', port: 0 });
  const result = await makeLoopbackS3RevisionQuizTransport({ port: Number(new URL(address).port), deadlineMs: 2000 }).generate(request);
  assert.deepEqual(result, expected);
  assert.equal(generated, 1);
});

test('a model transport accepts only replies that S3 tags as model generation', async (t) => {
  const request = makeValidRequest();
  for (const [mode, accepted] of [['model', true], ['mock', false], [undefined, false]] as const) {
    const fixture = await startFixtureServer(async (req, res) => {
      await readRequestBody(req);
      res.writeHead(200, { 'content-type': 'application/json', ...(mode ? { 'x-knowledge-s3-mode': mode } : {}) });
      res.end(JSON.stringify(makeValidPreparedResponse(request)));
    });
    t.after(() => fixture.close());
    const transport = makeLoopbackS3RevisionQuizTransport({ port: fixture.port, deadlineMs: 2_000, expectedMode: 'model' });
    if (accepted) assert.equal((await transport.generate(request)).targetNotionId, request.target.notionId);
    else await assert.rejects(transport.generate(request), (error: unknown) =>
      error instanceof S3RevisionQuizTransportError && error.code === 'INVALID_RESPONSE');
  }
});
