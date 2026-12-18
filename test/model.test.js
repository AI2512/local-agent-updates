import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createModel, createStreamParser } from '../src/core/model.js';

const fixtures = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures');
const streamTool = await fs.readFile(path.join(fixtures, 'stream-tool.txt'));
const streamText = await fs.readFile(path.join(fixtures, 'stream-text.txt'));

// ---------------------------------------------------------------- helpers

// A fake fetch that answers with the given bytes as a stream body.
function fakeFetch({ status = 200, bytes = streamText, health = null, error = null } = {}) {
  const calls = [];
  const fetchImpl = async (url, opts) => {
    calls.push({ url, opts });
    if (error) throw error;
    if (url.endsWith('/health')) return health ? health() : { status: 200 };
    return {
      status,
      async text() { return 'server said no'; },
      body: {
        getReader() {
          let sent = false;
          return {
            async read() {
              if (!sent) {
                sent = true;
                return { done: false, value: bytes };
              }
              return { done: true, value: undefined };
            },
            async cancel() {},
          };
        },
      },
    };
  };
  return { calls, fetch: fetchImpl };
}

function modelFor(fetchImpl) {
  const fn = typeof fetchImpl === 'function' ? fetchImpl : fetchImpl.fetch;
  return createModel({ baseUrl: 'http://127.0.0.1:8080', fetch: fn });
}

// Feeds the bytes to a parser in the given piece sizes and returns the events.
function feed(bytes, sizes) {
  const events = [];
  const parser = createStreamParser((event, data) => events.push([event, data]));
  let offset = 0;
  let i = 0;
  while (offset < bytes.length) {
    const size = sizes === 'whole' ? bytes.length - offset : sizes[i++ % sizes.length];
    parser.push(bytes.subarray(offset, offset + size));
    offset += size;
  }
  parser.end();
  return events;
}

function eventsOf(events, name) {
  return events.filter(([e]) => e === name).map(([, data]) => data);
}

// Deterministic "random" piece sizes.
function randomSizes(seed, max) {
  let state = seed;
  return () => {
    state = (state * 1103515245 + 12345) % 2147483648;
    return 1 + (state % max);
  };
}

// ---------------------------------------------------------------- parser

test('parser: the tool recording, fed whole', () => {
  const events = feed(streamTool, 'whole');

  assert.equal(eventsOf(events, 'thinking').join(''), 'The user wants to read both files at once.');
  const calls = eventsOf(events, 'tool_call');
  assert.equal(calls.length, 2);
  assert.deepEqual(calls[0], {
    id: 'iwUAIOkT5weoDEPi642FMb85uibebH0w',
    type: 'function',
    function: { name: 'read_file', arguments: '{"path":"src/app.js"}' },
  });
  assert.deepEqual(calls[1], {
    id: 'CqvyiUy4N1mgAY5XVe6saDOth7RzQu1J',
    type: 'function',
    function: { name: 'read_file', arguments: '{"path":"src/login.js"}' },
  });
  assert.deepEqual(eventsOf(events, 'usage')[0], {
    completion_tokens: 64,
    prompt_tokens: 185,
    total_tokens: 249,
    prompt_tokens_details: { cached_tokens: 0 },
  });
  assert.deepEqual(eventsOf(events, 'done'), ['tool_calls']);
});

test('parser: the text recording, fed whole', () => {
  const events = feed(streamText, 'whole');

  assert.equal(
    eventsOf(events, 'thinking').join(''),
    'The user asks: answer in Russian, two short sentences: why are tests needed in programming?' +
    " There's a read_file tool... but no file mentioned. Probably just answer. Maybe I should check" +
    " if there's a file? The task says \"Ответь по-русски\" — just answer. No path given, so no tool needed."
  );
  assert.equal(eventsOf(events, 'text').join(''), 'Тесты проверяют, что код работает так, как задумано,' +
    ' и помогают находить ошибки ещё до релиза. Кроме них, код проще дорабатывать и рефакторить:' +
    ' тесты сразу показывают, если что-то сломалось.');
  assert.equal(eventsOf(events, 'tool_call').length, 0);
  assert.equal(eventsOf(events, 'usage')[0].completion_tokens, 127);
  assert.deepEqual(eventsOf(events, 'done'), ['stop']);
});

test('parser: one byte at a time gives the same result as whole', () => {
  for (const bytes of [streamTool, streamText]) {
    assert.deepEqual(feed(bytes, 'whole'), feed(bytes, [1]));
  }
});

test('parser: random pieces give the same result as whole', () => {
  for (const bytes of [streamTool, streamText]) {
    const next = randomSizes(42, 97);
    const sizes = [];
    while (sizes.length < bytes.length) sizes.push(next());
    assert.deepEqual(feed(bytes, 'whole'), feed(bytes, sizes));
  }
});

test('parser: a character split in the middle is still whole', () => {
  // "Т" is two UTF-8 bytes; feed the recording one byte at a time and the
  // Cyrillic answer must come out without a single replacement character.
  const events = feed(streamText, [1]);
  const text = eventsOf(events, 'text').join('');
  assert.ok(text.startsWith('Тесты'));
  assert.ok(!text.includes('\uFFFD'));
  assert.equal(text, eventsOf(feed(streamText, 'whole'), 'text').join(''));
});

test('parser: two tool calls in one reply are joined by index', () => {
  const bytes = Buffer.from(
    'data: {"choices":[{"index":0,"delta":{"tool_calls":[{"index":0,"id":"a","type":"function",' +
    '"function":{"name":"read_file","arguments":"{\\"path\\":"}}]},"finish_reason":null}]}\n\n' +
    'data: {"choices":[{"index":0,"delta":{"tool_calls":[{"index":1,"id":"b","type":"function",' +
    '"function":{"name":"list_files","arguments":"{\\"path\\":"}}]},"finish_reason":null}]}\n\n' +
    'data: {"choices":[{"index":0,"delta":{"tool_calls":[{"index":0,"function":{"arguments":"\\"src\\"}"}}]},' +
    '"finish_reason":null}]}\n\n' +
    'data: {"choices":[{"index":0,"delta":{"tool_calls":[{"index":1,"function":{"arguments":"\\".\\"}"}}]},' +
    '"finish_reason":null}]}\n\n' +
    'data: {"choices":[{"index":0,"delta":{},"finish_reason":"tool_calls"}]}\n\n' +
    'data: [DONE]\n\n'
  );
  const calls = eventsOf(feed(bytes, 'whole'), 'tool_call');
  assert.deepEqual(calls, [
    { id: 'a', type: 'function', function: { name: 'read_file', arguments: '{"path":"src"}' } },
    { id: 'b', type: 'function', function: { name: 'list_files', arguments: '{"path":"."}' } },
  ]);
});

test('parser: broken JSON in one line is skipped, the rest survives', () => {
  const bytes = Buffer.from(
    'data: {"choices":[{"index":0,"delta":{"content":"a"}}]}\n\n' +
    'data: {"choices":[{"index":0,"delta":{"content":"b"}}\n\n' +
    'data: {"choices":[{"index":0,"delta":{"content":"c"}}]}\n\n' +
    'data: {"choices":[{"index":0,"delta":{},"finish_reason":"stop"}]}\n\n' +
    'data: [DONE]\n\n'
  );
  const events = feed(bytes, 'whole');
  assert.equal(eventsOf(events, 'text').join(''), 'ac');
  assert.deepEqual(eventsOf(events, 'done'), ['stop']);
});

test('parser: CRLF lines and a missing final newline', () => {
  const bytes = Buffer.from(
    'data: {"choices":[{"index":0,"delta":{"content":"x"}}]}\r\n\r\n' +
    'data: {"choices":[{"index":0,"delta":{"content":"y"}}]}'
  );
  assert.equal(eventsOf(feed(bytes, 'whole'), 'text').join(''), 'xy');
});

// ---------------------------------------------------------------- health

test('health: 200 is ready, 503 is loading, no answer is offline', async () => {
  const ready = modelFor(fakeFetch({ health: () => ({ status: 200 }) }));
  assert.equal(await ready.health(), 'ready');

  const loading = modelFor(fakeFetch({ health: () => ({ status: 503 }) }));
  assert.equal(await loading.health(), 'loading');

  const offline = modelFor(fakeFetch({ error: new TypeError('fetch failed') }));
  assert.equal(await offline.health(), 'offline');
});

// ---------------------------------------------------------------- chat

test('chat: the tool recording becomes one assistant message', async () => {
  const fake = fakeFetch({ bytes: streamTool });
  const model = modelFor(fake.fetch);

  const result = await model.chat({ messages: [{ role: 'user', content: 'read both files' }] });

  assert.equal(result.ok, true);
  assert.deepEqual(result.message, {
    role: 'assistant',
    content: null,
    reasoning_content: 'The user wants to read both files at once.',
    tool_calls: [
      { id: 'iwUAIOkT5weoDEPi642FMb85uibebH0w', type: 'function', function: { name: 'read_file', arguments: '{"path":"src/app.js"}' } },
      { id: 'CqvyiUy4N1mgAY5XVe6saDOth7RzQu1J', type: 'function', function: { name: 'read_file', arguments: '{"path":"src/login.js"}' } },
    ],
  });
  assert.equal(result.usage.total_tokens, 249);
  assert.equal(result.finishReason, 'tool_calls');

  // The request went to the right place with the right shape.
  assert.equal(fake.calls[0].url, 'http://127.0.0.1:8080/v1/chat/completions');
  const body = JSON.parse(fake.calls[0].opts.body);
  assert.equal(body.model, 'qwen4');
  assert.equal(body.stream, true);
  assert.deepEqual(body.stream_options, { include_usage: true });
  assert.deepEqual(body.messages, [{ role: 'user', content: 'read both files' }]);
  assert.equal(body.tools, undefined);
});

test('chat: tools are sent when given, and the text reply streams out', async () => {
  const thinking = [];
  const text = [];
  const fake = fakeFetch({ bytes: streamText });
  const model = modelFor(fake.fetch);

  const result = await model.chat({
    messages: [{ role: 'user', content: 'why tests?' }],
    tools: [{ type: 'function', function: { name: 'read_file' } }],
    onThinking: (piece) => thinking.push(piece),
    onText: (piece) => text.push(piece),
  });

  assert.equal(result.ok, true);
  assert.equal(result.message.content, eventsOf(feed(streamText, 'whole'), 'text').join(''));
  assert.equal(result.message.tool_calls, undefined);
  assert.equal(result.finishReason, 'stop');
  assert.equal(thinking.join(''), result.message.reasoning_content);
  assert.equal(text.join(''), result.message.content);
  assert.deepEqual(JSON.parse(fake.calls[0].opts.body).tools, [{ type: 'function', function: { name: 'read_file' } }]);
});

test('chat: a 500 answer is a failure with the body in the reason', async () => {
  const model = modelFor(fakeFetch({ status: 500 }));

  const result = await model.chat({ messages: [] });

  assert.equal(result.ok, false);
  assert.equal(result.stopped, false);
  assert.match(result.reason, /HTTP 500/);
  assert.match(result.reason, /server said no/);
});

test('chat: an offline server is a failure', async () => {
  const model = modelFor(fakeFetch({ error: new TypeError('fetch failed') }));

  const result = await model.chat({ messages: [] });

  assert.equal(result.ok, false);
  assert.equal(result.stopped, false);
  // A sentence for the person, not the raw "fetch failed" text.
  assert.match(result.reason, /Qwen4/);
  assert.ok(!result.reason.includes('fetch failed'));
});

test('chat: a connection that closes early is a failure that keeps what arrived', async () => {
  // The stream ends right after the first content chunk, with no finish_reason
  // and no [DONE]. A half answer must not look complete.
  // (The first line has "content":null, so look for a real content value.)
  const firstContent = streamText.indexOf(Buffer.from('"content":"'));
  const cut = streamText.subarray(0, streamText.indexOf(Buffer.from('\n'), firstContent) + 1);
  const model = modelFor(fakeFetch({ bytes: cut }));

  const result = await model.chat({ messages: [] });

  assert.equal(result.ok, false);
  assert.equal(result.stopped, false);
  assert.match(result.reason, /lost|finished/i);
  assert.ok(result.message);
  assert.ok(result.message.content.length > 0);
  const full = eventsOf(feed(streamText, 'whole'), 'text').join('');
  assert.ok(full.startsWith(result.message.content));
  assert.ok(result.message.content.length < full.length);
});

test('chat: stopping halfway keeps the text received so far', async () => {
  // The body is a stream of small chunks; the signal aborts as soon as the
  // first piece of answer text arrives, so the reply is stopped mid-stream.
  const chunks = [];
  let offset = 0;
  while (offset < streamText.length) {
    const size = Math.min(200, streamText.length - offset);
    chunks.push(streamText.subarray(offset, offset + size));
    offset += size;
  }

  const controller = new AbortController();
  let i = 0;
  let abortNow = false;
  const fetchImpl = async () => ({
    status: 200,
    headers: { get: () => 'text/event-stream' },
    body: {
      getReader() {
        return {
          async read() {
            if (i < chunks.length) return { done: false, value: chunks[i++] };
            return { done: true, value: undefined };
          },
          async cancel() {},
        };
      },
    },
  });

  const model = modelFor(fetchImpl);
  const text = [];
  const result = await model.chat({
    messages: [],
    signal: controller.signal,
    onText: (piece) => {
      text.push(piece);
      if (!abortNow) {
        abortNow = true;
        controller.abort();
      }
    },
  });

  assert.equal(result.ok, false);
  assert.equal(result.stopped, true);
  assert.match(result.reason, /stopped/i);
  assert.ok(result.message);
  assert.ok(result.message.content.length > 0);
  assert.equal(result.message.content, text.join(''));
  // The kept text is a prefix of the full answer, and shorter than it.
  const full = eventsOf(feed(streamText, 'whole'), 'text').join('');
  assert.ok(full.startsWith(result.message.content));
  assert.ok(result.message.content.length < full.length);
  // The stop really happened mid-stream, not at the end.
  assert.ok(abortNow);
  assert.ok(i < chunks.length);
});

test('chat: a signal that is already aborted stops before the request', async () => {
  const fake = fakeFetch({});
  const model = modelFor(fake.fetch);
  const controller = new AbortController();
  controller.abort();

  const result = await model.chat({ messages: [], signal: controller.signal });

  assert.equal(result.ok, false);
  assert.equal(result.stopped, true);
  assert.equal(fake.calls.length, 0);
});

// ---------------------------------------------------------------- fixes

test('tool calls: the returned message has the API shape { id, type, function: { name, arguments } }', async () => {
  const model = modelFor(fakeFetch({ bytes: streamTool }));

  const result = await model.chat({ messages: [{ role: 'user', content: 'read both files' }] });

  assert.equal(result.ok, true);
  assert.equal(result.message.tool_calls.length, 2);
  for (const call of result.message.tool_calls) {
    assert.deepEqual(Object.keys(call).sort(), ['function', 'id', 'type']);
    assert.equal(call.type, 'function');
    assert.equal(typeof call.id, 'string');
    assert.deepEqual(Object.keys(call.function).sort(), ['arguments', 'name']);
    assert.equal(call.function.name, 'read_file');
    // The message can go straight back into the history the server accepts.
    assert.doesNotThrow(() => JSON.parse(call.function.arguments));
  }
});

test('chat: an error inside the stream is a failure with the server message', async () => {
  const bytes = Buffer.from(
    'data: {"choices":[{"index":0,"delta":{"content":"half an answer"}}]}\n\n' +
    'data: {"error":{"code":500,"message":"context size exceeded"}}\n\n'
  );
  const model = modelFor(fakeFetch({ bytes }));

  const result = await model.chat({ messages: [] });

  assert.equal(result.ok, false);
  assert.equal(result.stopped, false);
  assert.match(result.reason, /context size exceeded/);
  assert.ok(result.message);
  assert.equal(result.message.content, 'half an answer');
});

test('chat: a read that fails mid-stream is a failure that keeps what arrived', async () => {
  // Two chunks arrive, then the read throws: the connection died mid-answer.
  const firstContent = streamText.indexOf(Buffer.from('"content":"'));
  const lineEnd = streamText.indexOf(Buffer.from('\n'), firstContent);
  const chunk1 = streamText.subarray(0, lineEnd + 1);
  const chunk2 = streamText.subarray(lineEnd + 1, lineEnd + 300);
  let reads = 0;
  const fetchImpl = async () => ({
    status: 200,
    body: {
      getReader() {
        return {
          async read() {
            reads += 1;
            if (reads === 1) return { done: false, value: chunk1 };
            if (reads === 2) return { done: false, value: chunk2 };
            throw new TypeError('terminated');
          },
          async cancel() {},
        };
      },
    },
  });
  const model = modelFor(fetchImpl);

  const result = await model.chat({ messages: [] });

  assert.equal(result.ok, false);
  assert.equal(result.stopped, false);
  // A sentence for the person, not the raw error text.
  assert.match(result.reason, /Qwen4/);
  assert.ok(!result.reason.includes('terminated'));
  assert.ok(result.message);
  assert.ok(result.message.content.length > 0);
  const full = eventsOf(feed(streamText, 'whole'), 'text').join('');
  assert.ok(full.startsWith(result.message.content));
  assert.ok(result.message.content.length < full.length);
});

test('health: a server that accepts but never answers is offline after at most 3 seconds', async () => {
  const started = Date.now();
  // The fake fetch never resolves and ignores the abort signal, like a server
  // that takes the connection and says nothing.
  const model = modelFor(() => new Promise(() => {}));

  const state = await model.health();
  const elapsed = Date.now() - started;

  assert.equal(state, 'offline');
  assert.ok(elapsed <= 3500, `health took ${elapsed} ms`);
});

test('chat: broken tool call arguments are sent as "{}" without changing the caller\'s messages', async () => {
  const messages = [
    { role: 'user', content: 'go' },
    {
      role: 'assistant',
      content: null,
      tool_calls: [
        { id: '1', type: 'function', function: { name: 'read_file', arguments: '{"path":' } }, // cut off
        { id: '2', type: 'function', function: { name: 'list_files', arguments: '' } }, // empty
        { id: '3', type: 'function', function: { name: 'list_files', arguments: '[1,2]' } }, // a list
        { id: '4', type: 'function', function: { name: 'read_file', arguments: '{"path":"a.js"}' } }, // good
      ],
    },
    { role: 'tool', tool_call_id: '1', content: 'line 1' },
  ];
  const snapshot = structuredClone(messages);
  const fake = fakeFetch({ bytes: streamText });
  const model = modelFor(fake.fetch);

  const result = await model.chat({ messages });

  assert.equal(result.ok, true);
  const sent = JSON.parse(fake.calls[0].opts.body).messages;
  assert.deepEqual(
    sent[1].tool_calls.map((call) => call.function.arguments),
    ['{}', '{}', '{}', '{"path":"a.js"}']
  );
  // Ids, names and the rest of the call survive; only the arguments change.
  assert.deepEqual(sent[1].tool_calls.map((call) => call.id), ['1', '2', '3', '4']);
  assert.deepEqual(sent[1].tool_calls.map((call) => call.function.name), ['read_file', 'list_files', 'list_files', 'read_file']);
  assert.deepEqual(sent[0], messages[0]);
  assert.deepEqual(sent[2], messages[2]);
  // The messages passed in are not changed.
  assert.deepEqual(messages, snapshot);
});