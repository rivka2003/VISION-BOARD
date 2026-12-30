const express = require('express')
const cors = require('cors')
const axios = require('axios')
const path = require('node:path')
const { isIP } = require('node:net')
const { createQuota, BUSY } = require('./quota')

const clientDistPath = path.join(__dirname, '..', 'client', 'dist')
const fields = new Set([
  'hobby', 'dreamJob', 'travel', 'health', 'relationships', 'finance',
  'learning', 'home', 'adventure', 'creativity', 'captionOne', 'captionTwo',
])

function isText(value) {
  return typeof value === 'string' && value.length <= 60 &&
    value.trim().length > 0 && !/[<>\x00-\x1f\x7f]/.test(value)
}

function parseBoard(body) {
  if (!Array.isArray(body?.categories) || Object.keys(body).length !== 1) return null
  const { categories } = body
  if (!categories.length || categories.length > fields.size) return null

  const ids = new Set()
  const board = []
  for (const item of categories) {
    if (!fields.has(item?.id) || ids.has(item.id) || !isText(item.query)) return null
    if (Object.keys(item).some((key) => !['id', 'query', 'label'].includes(key))) return null
    if (item.label !== undefined && !isText(item.label)) return null
    ids.add(item.id)
    board.push({ id: item.id, query: item.query.trim().replace(/ +/g, ' ') })
  }
  return board
}

function searchPhotos(query, accessKey) {
  return axios.get('https://api.unsplash.com/search/photos', {
    params: { query, per_page: 1, orientation: 'landscape', content_filter: 'high' },
    headers: {
      Authorization: `Client-ID ${accessKey}`,
      'Accept-Version': 'v1',
      'User-Agent': 'vision-board-generator',
    },
    timeout: 10000,
    maxRedirects: 0,
  })
}

function imageFor(photo) {
  if (!photo) return null
  return {
    url: photo.urls?.regular || photo.urls?.full,
    credit: {
      name: photo.user?.name || 'Unsplash Photographer',
      profileUrl: photo.user?.links?.html || 'https://unsplash.com',
      photoUrl: photo.links?.html || 'https://unsplash.com',
    },
  }
}

function createApp({
  accessKey = process.env.UNSPLASH_ACCESS_KEY,
  renderUrl = process.env.RENDER_EXTERNAL_URL,
  search = searchPhotos,
  quota = createQuota(),
} = {}) {
  const app = express()
  const origins = renderUrl
    ? [new URL(renderUrl).origin]
    : ['http://localhost:5173', 'http://127.0.0.1:5173',
       `http://localhost:${process.env.PORT || 5000}`, `http://127.0.0.1:${process.env.PORT || 5000}`]

  app.disable('x-powered-by')
  app.use((req, res, next) => {
    res.set('X-Content-Type-Options', 'nosniff')
    res.set('Referrer-Policy', 'strict-origin-when-cross-origin')
    res.set('Content-Security-Policy', "frame-ancestors 'self'; base-uri 'self'; object-src 'none'")
    next()
  })

  app.get('/health', (req, res) => res.json({ ok: true }))
  app.use('/api/images', (req, res, next) => {
    res.set('Cache-Control', 'no-store')
    if (!origins.includes(req.get('Origin'))) {
      return res.status(403).json({ code: 'ORIGIN_DENIED' })
    }
    next()
  }, cors({ origin: origins, methods: ['POST'], allowedHeaders: ['Content-Type'] }))

  app.post('/api/images', express.json({ limit: '8kb', inflate: false }), async (req, res) => {
    const board = parseBoard(req.body)
    if (!board) return res.status(400).json({ code: 'INVALID_BOARD' })
    if (!accessKey) return res.status(503).json({ code: 'UNAVAILABLE' })

    // Only rely on the edge-provided address on Render. Ignore arbitrary forwarded lists.
    const edgeIp = req.get('CF-Connecting-IP')
    const ip = renderUrl && isIP(edgeIp) ? edgeIp : req.ip
    const queries = [...new Set(board.map(({ query }) => query.toLowerCase()))]
    const denied = quota.reserve(ip, queries.length)
    if (denied) return res.status(429).json({ code: denied })

    const results = await Promise.all(queries.map(async (query) => {
      try {
        const { data, headers } = await search(query, accessKey)
        quota.observe(headers)
        return { image: imageFor(data.results[0]) }
      } catch (error) {
        const { status, headers, data } = error.response || {}
        const exhausted = status === 429 || headers?.['x-ratelimit-remaining'] === '0' ||
          (status === 403 && /rate.?limit|quota|exceeded/i.test(JSON.stringify(data)))
        quota.observe(headers, exhausted)
        return { code: exhausted ? BUSY : 'UNAVAILABLE' }
      }
    }))

    if (results.some((result) => result.code === BUSY)) {
      return res.status(429).json({ code: BUSY })
    }
    if (results.some((result) => result.code)) {
      return res.status(502).json({ code: 'UNAVAILABLE' })
    }
    const photos = new Map(queries.map((query, i) => [query, results[i].image]))
    const images = Object.fromEntries(board.map(({ id, query }) => [id, photos.get(query.toLowerCase())]))
    res.json({ images })
  })

  app.use(express.static(clientDistPath))
  app.use((req, res, next) => {
    if (req.method !== 'GET' || req.path.startsWith('/api/')) return next()
    return res.sendFile(path.join(clientDistPath, 'index.html'))
  })

  // Never forward parser errors, provider responses, or stack traces to the browser.
  app.use((err, req, res, next) => {
    if (res.headersSent) return next(err)
    if (err.status >= 400 && err.status < 500) {
      return res.status(err.status).json({ code: 'INVALID_BOARD' })
    }
    res.status(500).json({ code: 'UNAVAILABLE' })
  })
  return app
}

if (require.main === module) {
  require('dotenv').config({ path: path.join(__dirname, '.env'), quiet: true })
  const port = process.env.PORT || 5000
  createApp().listen(port, () => console.log(`Server listening on port ${port}`))
}

module.exports = { createApp }
