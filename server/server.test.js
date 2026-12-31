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
  return async (body, origin = renderUrl, method = 'POST', route = 'images') => {
    const response = await fetch(`http://127.0.0.1:${server.address().port}/api/${route}`, {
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
  const result = await post({ categories: [item, { id: 'hobby', query: ' alps ' }] })
  assert.equal(result.status, 200)
  const { images } = JSON.parse(result.text)
  assert.equal(images.travel.url, 'photo')
  assert.deepEqual(images.hobby, images.travel)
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
      assert.deepEqual(JSON.parse(result.text), { code: 'IMAGE_LIMIT', maxPhotos: 0 })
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

test('three full boards can each export, then the next limit is shown before searching', async (t) => {
  let time = 0
  const quota = createQuota(() => time)
  const ids = ['hobby','dreamJob','travel','health','relationships','finance','learning','adventure']
  const body = { categories: ids.map(id => ({ id, query: id })) }
  const search = t.mock.fn(async query => ({
    data: { results: [photo(query)] },
    headers: { 'x-ratelimit-limit': '50' },
  }))
  const notify = t.mock.fn(async () => ({}))
  const post = await start(t, search, { notify, quota })
  const status = async () => JSON.parse((await post(undefined, renderUrl, 'GET', 'availability')).text)
  assert.deepEqual(await status(), { maxPhotos: 8, code: null })
  const receipts = []
  for (let i = 0; i < 3; i++) {
    const response = await post(body)
    assert.equal(response.status, 200)
    assert.ok(!response.text.includes('test-only'))
    receipts.push(JSON.parse(response.text).receipt)
    time += 5000
  }
  assert.equal(notify.mock.callCount(), 0)
  assert.equal((await status()).maxPhotos, 1)
  assert.equal((await post(body)).status, 429)
  assert.equal(search.mock.callCount(), 24)
  for (const receipt of receipts) {
    assert.equal((await post({ receipt }, renderUrl, 'POST', 'downloads')).status, 204)
  }
  assert.equal(notify.mock.callCount(), 24)
  assert.equal((await post(valid)).status, 200)
  assert.equal((await status()).maxPhotos, 0)
  time = 3620000
  assert.equal((await status()).maxPhotos, 8)
})

function photo(id) {
  return {
    urls: { regular: 'https://images.unsplash.com/' + id },
    links: {
      html: 'https://unsplash.com/photos/' + id,
      download_location: 'https://api.unsplash.com/photos/' + id + '/download?ixid=abc%2F123',
    },
    user: { name: 'Test', links: { html: 'https://unsplash.com/@sample' } },
  }
}

test('only signed, matched Unsplash photos are reported, with original parameters', async (t) => {
  const notify = t.mock.fn(async () => ({}))
  const search = async query => ({ data: { results: query === 'none' ? [] : [photo('a-b_c')] } })
  const post = await start(t, search, { notify })
  const result = await post({ categories: [item, {id:'hobby',query:'lake'}, {id:'health',query:'none'}] })
  const { receipt, images } = JSON.parse(result.text)
  assert.equal(images.health, null)
  assert.ok(receipt)
  for (const link of [images.travel.credit.profileUrl, images.travel.credit.photoUrl]) {
    assert.equal(new URL(link).searchParams.get('utm_source'), 'vision_board')
    assert.equal(new URL(link).searchParams.get('utm_medium'), 'referral')
  }
  const report = (value, origin = renderUrl) => post({receipt:value}, origin, 'POST', 'downloads')
  assert.equal((await report('bad')).status, 400)
  assert.equal((await report('x'+receipt)).status, 400)
  assert.equal((await report(receipt, 'https://other.example')).status, 403)
  assert.equal(notify.mock.callCount(), 0)
  assert.equal((await report(receipt)).status, 204)
  assert.equal((await report(receipt)).status, 429)
  assert.equal(notify.mock.callCount(), 1)
  assert.equal(notify.mock.calls[0].arguments[0], 'https://api.unsplash.com/photos/a-b_c/download?ixid=abc%2F123')
})

test('unsupported download origins and missing photos release report capacity', async (t) => {
  const external = photo('one')
  external.links.download_location = 'https://other.example/photos/one/download'
  const quota = createQuota()
  quota.observe({ 'x-ratelimit-limit': '4' })
  const post = await start(t, async () => ({ data: { results: [external] } }), { quota })
  assert.equal(JSON.parse((await post(valid)).text).receipt, null)
  assert.equal(quota.availability('another').maxPhotos, 1)
  assert.equal(quota.reserve('another', 1).board.pending, 1)
  assert.equal(quota.availability('third').maxPhotos, 0)
})

test('removed inputs cannot start a search', async (t) => {
  const search = t.mock.fn()
  const post = await start(t, search)
  for (const id of ['home','creativity','captionOne','captionTwo','motivation','mindset']) {
    assert.equal((await post({ categories: [{ id, query:'flowers' }] })).status, 400)
  }
  assert.equal(search.mock.callCount(), 0)
})

test('personal allowance and rolling shared budget', () => {
  let time = 0
  const quota = createQuota(() => time)
  for (let i = 0; i < 12; i++) {
    assert.ok(quota.reserve('one',1).board)
    time += 5000
  }
  assert.equal(quota.reserve('one',1).code,'VISITOR_LIMIT')
  assert.ok(quota.reserve('two',8).board)
  assert.equal(quota.reserve('three',6).code,'IMAGE_LIMIT')
  time = 3660000
  assert.ok(quota.reserve('one',8).board)
})

test('use the provider plan and resume after its retry delay', () => {
  let time = 0
  const quota = createQuota(() => time)
  quota.observe({ 'x-ratelimit-limit': '1000' })
  for (let i = 0; i < 6; i++) assert.ok(quota.reserve(String(i), 8).board)
  quota.observe({ 'x-ratelimit-remaining': '0', 'retry-after': '90' })
  time = 89000
  assert.equal(quota.reserve('next', 1).code, 'IMAGE_LIMIT')
  time = 90000
  assert.ok(quota.reserve('next', 1).board)
})

test('a low provider balance limits new searches without spending a request', () => {
  let time = 0
  const quota = createQuota(() => time)
  quota.observe({ 'x-ratelimit-remaining': '5' })
  quota.observe({ 'x-ratelimit-remaining': '9' })
  assert.equal(quota.availability('guest').maxPhotos, 2)
  assert.equal(quota.reserve('guest', 3).code, 'IMAGE_LIMIT')
  time = 3600000
  assert.equal(quota.availability('guest').maxPhotos, 8)
})

test('a result without an image URL is omitted from the board and download reports', async (t) => {
  const missing = photo('missing')
  delete missing.urls
  const post = await start(t, async () => ({ data: { results: [missing] } }))
  const { images, receipt } = JSON.parse((await post(valid)).text)
  assert.deepEqual(Object.values(images), [null])
  assert.equal(receipt, null)
})
