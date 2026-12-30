const test = require('node:test')
const assert = require('node:assert/strict')
const { once } = require('node:events')
const { createApp } = require('./server')
const { createQuota } = require('./quota')

const renderUrl = 'https://board.example'
const item = { id: 'travel', query: 'Alps' }
const valid = { categories: [item] }

async function start(t, search, options = {}) {
  const app = createApp({ renderUrl, accessKey: 'test-only', search, ...options })
  const server = app.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => {
    server.close()
    server.closeAllConnections()
  })
  return async (body, origin = renderUrl, method = 'POST') => {
    const response = await fetch(`http://127.0.0.1:${server.address().port}/api/images`, {
      method,
      headers: { Origin: origin, 'Content-Type': 'application/json' },
      body: typeof body === 'string' ? body : JSON.stringify(body),
    })
    return { status: response.status, headers: response.headers, text: await response.text() }
  }
}

test('only the board origin gets access', async (t) => {
  const search = t.mock.fn()
  const post = await start(t, search)
  const allowed = await post(undefined, renderUrl, 'OPTIONS')
  assert.equal(allowed.headers.get('access-control-allow-origin'), renderUrl)
  const denied = await post(valid, 'https://unrelated.example')
  assert.equal(denied.status, 403)
  assert.equal(denied.headers.get('access-control-allow-origin'), null)
  assert.equal(search.mock.callCount(), 0)
})

test('reject malformed, unexpected, duplicate and oversize entries before search', async (t) => {
  const search = t.mock.fn()
  const post = await start(t, search)
  for (const body of [
    '{', {}, { categories: [] }, { categories: [item, item] }, { ...valid, extra: 1 },
    ...[null, { ...item, id: 'unknown' }, { ...item, extra: true },
      { ...item, label: {} }, ...[42, {}, ' ', 'a'.repeat(61), '<tag>'].map(query => ({ ...item, query }))
    ].map(entry => ({ categories: [entry] })),
  ]) {
    const result = await post(body)
    assert.equal(result.status, 400)
    assert.deepEqual(JSON.parse(result.text), { code: 'INVALID_BOARD' })
  }
  assert.equal((await post({ categories: ['x'.repeat(9000)] })).status, 413)
  assert.equal(search.mock.callCount(), 0)
})

test('equivalent searches use one call and keep both tiles', async (t) => {
  const search = t.mock.fn(async () => ({ data: { results: [{ urls: { regular: 'photo' } }] } }))
  const post = await start(t, search)
  const result = await post({ categories: [item, { id: 'captionOne', query: ' alps ' }] })
  assert.equal(result.status, 200)
  const { images } = JSON.parse(result.text)
  assert.equal(images.travel.url, 'photo')
  assert.deepEqual(images.captionOne, images.travel)
  assert.equal(result.headers.get('cache-control'), 'no-store')
  assert.equal((await post(valid)).status, 429)
  assert.equal(search.mock.callCount(), 1)
})

test('quota responses trigger a safe message and pause further searches', async (t) => {
  for (const response of [
    { status: 429 },
    { status: 403, data: { errors: ['Rate Limit Exceeded'] } },
    { status: 403, headers: { 'x-ratelimit-remaining': '0' } },
  ]) {
    const search = t.mock.fn(async () => { throw { response } })
    const post = await start(t, search)
    for (let attempt = 0; attempt < 2; attempt++) {
      const result = await post(valid)
      assert.equal(result.status, 429)
      assert.deepEqual(JSON.parse(result.text), { code: 'IMAGE_LIMIT' })
    }
    assert.equal(search.mock.callCount(), 1)
  }
})

test('configuration and upstream failures return no internal details', async (t) => {
  const search = async () => { throw { response: { status: 401, data: 'internal' } } }
  for (const accessKey of ['', 'test-only']) {
    const post = await start(t, search, { accessKey })
    const result = await post(valid)
    assert.equal(result.status, accessKey ? 502 : 503)
    assert.deepEqual(JSON.parse(result.text), { code: 'UNAVAILABLE' })
  }
})

test('per-visitor and shared budgets reserve whole boards and roll over', () => {
  let time = 0
  const quota = createQuota(() => time)
  for (const visitor of ['one', 'two']) {
    assert.equal(quota.reserve(visitor, 12), null)
    time += 5000
    assert.equal(quota.reserve(visitor, 12), null)
    time += 5000
    assert.equal(quota.reserve(visitor, 2), 'VISITOR_LIMIT')
  }
  assert.equal(quota.reserve('three', 3), 'IMAGE_LIMIT')
  assert.equal(quota.reserve('three', 2), null)
  time = 3600000
  assert.equal(quota.reserve('one', 12), null)
})

test('use the provider plan and resume after its retry delay', () => {
  let time = 0
  const quota = createQuota(() => time)
  quota.observe({ 'x-ratelimit-limit': '1000' })
  for (let i = 0; i < 6; i++) assert.equal(quota.reserve(String(i), 12), null)
  quota.observe({ 'x-ratelimit-remaining': '0', 'retry-after': '90' })
  time = 89000
  assert.equal(quota.reserve('next', 1), 'IMAGE_LIMIT')
  time = 90000
  assert.equal(quota.reserve('next', 1), null)
})
