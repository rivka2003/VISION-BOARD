require('dotenv').config({ path: require('path').join(__dirname, '.env') })
const express = require('express')
const cors = require('cors')
const axios = require('axios')
const path = require('path')

const app = express()
const PORT = process.env.PORT || 5000
const clientDistPath = path.join(__dirname, '..', 'client', 'dist')

app.use(cors())
app.use(express.json({ limit: '1mb' }))

const RATE_WINDOW_MS = 60 * 60 * 1000
const MAX_REQUESTS_PER_WINDOW = 12
const rateBucket = new Map()

const rateLimiter = (req, res, next) => {
  const now = Date.now()
  const key = req.headers['x-forwarded-for']?.split(',')[0]?.trim() || req.ip
  const entry = rateBucket.get(key) || { count: 0, resetAt: now + RATE_WINDOW_MS }

  if (now > entry.resetAt) {
    entry.count = 0
    entry.resetAt = now + RATE_WINDOW_MS
  }

  entry.count += 1
  rateBucket.set(key, entry)

  res.setHeader('X-RateLimit-Limit', String(MAX_REQUESTS_PER_WINDOW))
  res.setHeader(
    'X-RateLimit-Remaining',
    String(Math.max(0, MAX_REQUESTS_PER_WINDOW - entry.count))
  )
  res.setHeader('X-RateLimit-Reset', String(entry.resetAt))

  if (entry.count > MAX_REQUESTS_PER_WINDOW) {
    return res.status(429).json({
      error: 'Rate limit exceeded',
      details: 'Please wait a bit before generating another board.',
      userMessage:
        'Image generation is temporarily unavailable because the API request limit has been reached. Please try again later.',
    })
  }

  next()
}

const normalizeQuery = (value) => {
  if (!value) return ''
  const trimmed = String(value).trim().slice(0, 60)
  return trimmed.replace(/[\r\n\t]/g, ' ').replace(/\s{2,}/g, ' ')
}

const getFriendlyUnsplashMessage = (status, details, headers = {}) => {
  const normalizedDetails = String(details || '').toLowerCase()
  const remaining = Number(headers['x-ratelimit-remaining'])

  if (status === 429 || remaining === 0) {
    return 'Image generation is temporarily unavailable because the API request limit has been reached. Please try again later.'
  }

  if (
    status === 403 &&
    (
      normalizedDetails.includes('rate limit') ||
      normalizedDetails.includes('quota') ||
      normalizedDetails.includes('exceeded')
    )
  ) {
    return 'The image service has reached its current usage limit. Please try again later.'
  }

  return null
}

app.get('/health', (req, res) => {
  res.json({ ok: true })
})

app.post('/api/images', rateLimiter, async (req, res) => {
  const accessKey = process.env.UNSPLASH_ACCESS_KEY
  if (!accessKey) {
    return res.status(500).json({ error: 'Missing UNSPLASH_ACCESS_KEY in .env' })
  }

  const { categories } = req.body
  if (!Array.isArray(categories)) {
    return res.status(400).json({ error: 'categories must be an array' })
  }

  const trimmed = categories
    .map((item) => ({
      ...item,
      query: normalizeQuery(item?.query),
      label: normalizeQuery(item?.label),
    }))
    .filter((item) => item && item.query.length > 0)
    .slice(0, 12)

  try {
    const results = await Promise.all(
      trimmed.map(async (item) => {
        const response = await axios.get('https://api.unsplash.com/search/photos', {
          params: {
            query: item.query,
            per_page: 1,
            orientation: 'landscape',
            content_filter: 'high',
          },
          headers: {
            Authorization: `Client-ID ${accessKey}`,
            'Accept-Version': 'v1',
            'User-Agent': 'vision-board-generator',
          },
        })

        const first = response.data?.results?.[0]
        if (!first) {
          return { id: item.id, image: null }
        }

        return {
          id: item.id,
          image: {
            url: first.urls?.regular || first.urls?.full,
            alt: first.alt_description || item.label || item.query,
            label: item.label || '',
            query: item.query || '',
            credit: {
              name: first.user?.name || 'Unsplash Photographer',
              profileUrl: first.user?.links?.html || 'https://unsplash.com',
              photoUrl: first.links?.html || 'https://unsplash.com',
            },
          },
        }
      })
    )

    const images = results.reduce((acc, entry) => {
      acc[entry.id] = entry.image
      return acc
    }, {})

    res.json({ images })
  } catch (error) {
    const status = error.response?.status || 500
    const errorData = error.response?.data
    const responseHeaders = error.response?.headers || {}
    const requestId =
      responseHeaders['x-request-id'] || responseHeaders['x-unsplash-request-id']
    const details =
      errorData?.errors?.join(', ') ||
      errorData?.error ||
      (errorData ? JSON.stringify(errorData) : null) ||
      error.message
    const userMessage = getFriendlyUnsplashMessage(status, details, responseHeaders)

    console.error('Unsplash request failed:', {
      status,
      details,
      requestId,
      headers: responseHeaders,
    })

    res.status(status).json({
      error: 'Failed to fetch images from Unsplash',
      details,
      requestId,
      userMessage,
    })
  }
})

app.use(express.static(clientDistPath))

app.use((req, res, next) => {
  if (req.method !== 'GET' || req.path.startsWith('/api/')) {
    return next()
  }

  return res.sendFile(path.join(clientDistPath, 'index.html'))
})

app.listen(PORT, () => {
  console.log(`Server listening on http://localhost:${PORT}`)
})
