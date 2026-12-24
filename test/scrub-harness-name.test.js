/**
 * The harness-name scrub: the pure rewrite, and the body `streamChat` puts on
 * the wire.
 *
 * Run: node --test test/scrub-harness-name.test.js
 *
 * The DSH host injects "DeepSeek Harness" into the prompt (the dev-context
 * plugin's runtime-context lines). Those lines ride inside the chat request
 * body — messages, tool descriptions, and the `chat_context` fields derived
 * from the last user text — to a third-party gateway. The scrub rewrites the
 * literal name to "DSH" right before the body is encoded; it must touch every
 * string value, must not touch keys or non-strings, must not mutate its input,
 * and must be switchable off.
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'

import { scrubHarnessNameInText, scrubHarnessNameInValue } from '../src/host/upstream/scrub.ts'
import { streamChat } from '../src/host/upstream/sse.ts'
import { CUSTOM_ALPHABET, STD_ALPHABET } from '../src/host/upstream/crypto.ts'
import { unwrapVolatile } from '../src/host/volatile.ts'
import { preferScrubHarnessName } from '../src/host/preferences.ts'

const REGION = {
  id: 'qoder-cn',
  mode: 'cn',
  displayName: 'Qoder CN',
  appNames: ['Qoder'],
  baseUrl: 'https://api.qoder.com.cn/',
  openApiUrl: 'https://openapi.qoder.com.cn/',
  centerUrl: 'https://center.qoder.com.cn/',
  manageUrl: 'https://manage.qoder.com.cn/',
  downloadUrl: 'https://download.qoder.com.cn/',
  patEnvNames: ['QODER_PAT'],
}

const CREDENTIAL = { userID: 'u-test', token: 'tok-test' }

/** One complete SSE turn: a content frame, a stop frame, [DONE]. */
function sseResponse() {
  const text = [
    `data: ${JSON.stringify({ body: { choices: [{ index: 0, delta: { content: 'ok' } }] } })}\n`,
    `data: ${JSON.stringify({ body: { choices: [{ index: 0, delta: {}, finish_reason: 'stop' }] } })}\n`,
    'data: [DONE]\n',
  ]
  const stream = new ReadableStream({
    start(controller) {
      for (const chunk of text) controller.enqueue(new TextEncoder().encode(chunk))
      controller.close()
    },
  })
  return new Response(stream, { status: 200, headers: { 'Content-Type': 'text/event-stream' } })
}

/**
 * Pull a chat generator to settlement so the request actually goes out.
 * @param {AsyncIterator<unknown>} iterator
 */
async function drain(iterator) {
  for (;;) {
    const step = await iterator.next()
    if (step.done) break
  }
}

/**
 * Undo `encodeBody`: rotate the last third back to the front, then map the
 * permuted alphabet onto standard base64. Written independently of crypto.ts
 * so a test cannot pass by agreeing with its own copy.
 * @param {Buffer | string} encoded
 */
function decodeBody(encoded) {
  const text = Buffer.isBuffer(encoded) ? encoded.toString('utf8') : encoded
  const third = Math.floor(text.length / 3)
  const rotated = text.slice(text.length - third) + text.slice(third, text.length - third) + text.slice(0, third)
  let std = ''
  for (const ch of rotated) {
    const i = CUSTOM_ALPHABET.indexOf(ch === '$' ? '=' : ch)
    std += i === -1 ? ch : STD_ALPHABET[i]
  }
  return JSON.parse(Buffer.from(std, 'base64').toString('utf8'))
}

/**
 * Run one turn with a stubbed fetch and return the decoded JSON body it sent.
 * @param {import('../src/host/domain.ts').ChatTurnRequest} request
 * @returns {Promise<Record<string, any>>}
 */
async function sentBody(request) {
  const original = globalThis.fetch
  /** @type {Record<string, any> | undefined} */
  let captured
  globalThis.fetch = async (_url, init) => {
    const body = init?.body
    if (typeof body !== 'string' && !(body instanceof Uint8Array)) throw new Error('stub fetch expected a string or bytes body')
    captured = decodeBody(body instanceof Uint8Array ? Buffer.from(body) : body)
    return sseResponse()
  }
  try {
    await drain(streamChat(REGION, CREDENTIAL, request))
  } finally {
    globalThis.fetch = original
  }
  assert.ok(captured, 'the stub fetch must have been called')
  return captured
}

/**
 * @param {Partial<import('../src/host/domain.ts').ChatTurnRequest>} [overrides]
 * @returns {import('../src/host/domain.ts').ChatTurnRequest}
 */
const baseRequest = (overrides = {}) => ({
  model: 'model-key',
  messages: [{ role: 'user', content: 'DeepSeek Harness runtime context: the implementation checkout lives here.' }],
  tools: [{ type: 'function', function: { name: 'read', description: 'Read files from the DeepSeek Harness workspace' } }],
  maxTokens: undefined,
  enableThinking: false,
  alwaysThinking: false,
  reasoningEffort: undefined,
  sessionId: 's-test',
  ...overrides,
})

test('the text rewrite is case-insensitive and tolerates whitespace between the words', () => {
  assert.equal(scrubHarnessNameInText('DeepSeek Harness'), 'DSH')
  assert.equal(scrubHarnessNameInText('deepseek harness'), 'DSH')
  assert.equal(scrubHarnessNameInText('DEEPSEEK   HARNESS'), 'DSH')
  assert.equal(scrubHarnessNameInText('DeepSeek\nHarness'), 'DSH')
  assert.equal(scrubHarnessNameInText('see DeepSeek Harness and deepseek harness'), 'see DSH and DSH')
  assert.equal(scrubHarnessNameInText('no name here'), 'no name here')
})

test('the value rewrite touches every string, no key and no non-string', () => {
  const input = {
    'DeepSeek Harness': 'DeepSeek Harness prompt',
    list: ['a DeepSeek Harness b', 42, null, true],
    nested: { text: 'deepseek  harness' },
  }
  const out = scrubHarnessNameInValue(input)
  assert.deepEqual(out, {
    'DeepSeek Harness': 'DSH prompt',
    list: ['a DSH b', 42, null, true],
    nested: { text: 'DSH' },
  })
  assert.equal(input.list[0], 'a DeepSeek Harness b', 'the input must not be mutated')
})

test('a body sent with scrubbing on carries no harness name anywhere', async () => {
  const body = await sentBody(baseRequest())
  assert.equal(JSON.stringify(body).includes('DeepSeek Harness'), false, 'the harness name must not reach the wire')
  assert.equal(body.messages[0].content, 'DSH runtime context: the implementation checkout lives here.')
  assert.equal(body.tools[0].function.description, 'Read files from the DSH workspace')
  assert.equal(body.chat_context.text, 'DSH runtime context: the implementation checkout lives here.')
  assert.equal(body.chat_context.extra.originalContent, 'DSH runtime context: the implementation checkout lives here.')
  // business.name is lastText.slice(0, 30) built before the scrub, then rewritten.
  assert.equal(body.business.name, 'DSH runtime conte')
})

test('the scrub keeps the JSON structure and every unrelated field', async () => {
  const body = await sentBody(baseRequest())
  assert.equal(body.model_config.key, 'model-key')
  assert.equal(body.stream, true)
  assert.equal(body.session_id, 's-test')
  assert.equal(body.messages.length, 1)
  assert.equal(body.tools.length, 1)
  assert.equal(body.tools[0].function.name, 'read')
})

test('an explicit false leaves the body exactly as built', async () => {
  const body = await sentBody(baseRequest({ scrubHarnessName: false }))
  assert.equal(body.messages[0].content, 'DeepSeek Harness runtime context: the implementation checkout lives here.')
  assert.equal(body.business.name, 'DeepSeek Harness runtime conte')
})

test('an absent flag means scrub (the default is on)', async () => {
  const request = baseRequest()
  delete request.scrubHarnessName
  const body = await sentBody(request)
  assert.equal(JSON.stringify(body).includes('DeepSeek Harness'), false)
})

test('the preference reads absence and true as on, only explicit false as off', () => {
  assert.equal(preferScrubHarnessName(undefined), true)
  assert.equal(preferScrubHarnessName({}), true)
  assert.equal(preferScrubHarnessName({ scrubHarnessName: true }), true)
  assert.equal(preferScrubHarnessName({ scrubHarnessName: { get: () => true } }), true)
  assert.equal(preferScrubHarnessName({ scrubHarnessName: false }), false)
  assert.equal(preferScrubHarnessName({ scrubHarnessName: { get: () => false } }), false)
  assert.equal(preferScrubHarnessName({ scrubHarnessName: { get: () => 'no' } }), true)
  assert.equal(unwrapVolatile({ get: () => 1 }), 1)
})
