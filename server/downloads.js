const { createHmac, randomUUID, timingSafeEqual } = require('node:crypto')
const axios = require('axios')
const { MAX_PHOTOS } = require('./quota')

// Accept only the download URLs Unsplash returned. Keep the entire query
// string (including ixid) and never attach credentials to a redirect.
function downloadLinks(photos) {
  const links = new Map()
  for (const photo of photos) {
    const raw = photo?.links?.download_location
    if (!raw || !URL.canParse(raw)) continue
    const url = new URL(raw)
    if (url.origin === 'https://api.unsplash.com' && !url.username && !url.password &&
        /^\/photos\/[\w-]+\/download$/.test(url.pathname)) {
      links.set(url.pathname, url.href)
    }
  }
  return [...links.values()]
}

// A signed receipt lets a tab report its photos even after a Render restart.
// It contains only the approved links, a random ID and an expiry.
function createReceipts(accessKey) {
  const sign = (data) => createHmac('sha256', accessKey)
    .update('vision-board:download:v1:' + data).digest()

  function issue(board, photos) {
    const links = downloadLinks(photos)
    board.pending = links.length
    if (!links.length) return null
    board.id = randomUUID()
    const expires = Date.now() + 24 * 60 * 60 * 1000
    const data = Buffer.from(JSON.stringify({ id: board.id, links, expires })).toString('base64url')
    return data + '.' + sign(data).toString('base64url')
  }

  function verify(receipt) {
    if (typeof receipt !== 'string' || !/^[\w-]+\.[\w-]{43}$/.test(receipt)) return null
    const [data, signature] = receipt.split('.')
    if (!timingSafeEqual(sign(data), Buffer.from(signature, 'base64url'))) return null
    const claim = JSON.parse(Buffer.from(data, 'base64url').toString('utf8'))
    if (claim.expires <= Date.now() || claim.links.length > MAX_PHOTOS) return null
    return claim
  }
  return { issue, verify }
}

function notifyDownload(url, accessKey) {
  return axios.get(url, {
    headers: { Authorization: `Client-ID ${accessKey}`, 'Accept-Version': 'v1' },
    maxRedirects: 0,
    timeout: 5000,
  })
}

module.exports = { createReceipts, notifyDownload }
