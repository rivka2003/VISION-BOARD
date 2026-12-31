const HOUR = 60 * 60 * 1000
const BUSY = 'IMAGE_LIMIT'
const PERSONAL = 'VISITOR_LIMIT'
const MAX_PHOTOS = 8

// Rolling limits for a single Render instance. Hold one download per search
// until the photo is exported, the search misses, or the hour expires.
function createQuota(now = Date.now) {
  let limit = 50
  let pausedUntil = 0
  let providerRemaining = Infinity
  let observedUntil = 0
  let boards = []
  let downloads = []

  function capacity() {
    const time = now()
    boards = boards.filter((entry) => entry.time > time - HOUR)
    downloads = downloads.filter((entry) => entry.time > time - HOUR)
    if (time >= observedUntil) providerRemaining = Infinity
    const searched = boards.reduce((sum, b) => sum + b.searches, 0)
    const pending = boards.reduce((sum, b) => sum + b.pending, 0)
    const reported = downloads.reduce((sum, d) => sum + d.count, 0)
    const left = Math.min(limit - searched - reported, providerRemaining)
    return time < pausedUntil ? 0 : Math.max(0, left - pending)
  }

  function availability(ip) {
    const shared = Math.floor(capacity() / 2)
    const mine = boards.filter((board) => board.ip === ip)
    const searches = mine.reduce((sum, b) => sum + b.searches, 0)
    const personal = mine.length >= 12 ? 0 : Math.max(0, Math.ceil(limit / 2) - searches)
    const maxPhotos = Math.min(MAX_PHOTOS, shared, personal)
    const code = maxPhotos === MAX_PHOTOS ? null : shared <= personal ? BUSY : PERSONAL
    return { maxPhotos, code }
  }

  function reserve(ip, searches) {
    const status = availability(ip)
    if (searches > status.maxPhotos) return status
    const time = now()
    if (boards.some(b => b.ip === ip && time - b.time < 5000)) return { code: 'SLOW_DOWN' }
    const board = { time, ip, searches, pending: searches }
    boards.push(board)
    return { board }
  }

  function reserveDownload(id, count) {
    const free = capacity()
    const time = now()
    const board = boards.find(b => b.id === id)
    if (time < pausedUntil || providerRemaining < count || free + (board?.pending || 0) < count) return false
    if (downloads.some(d => d.id === id && time - d.time < 5000)) return false
    if (board) board.pending = 0
    downloads.push({ time, count, id })
    return true
  }

  function observe(headers = {}, exhausted = false) {
    const plan = Number(headers['x-ratelimit-limit'])
    if (Number.isSafeInteger(plan) && plan > 0) limit = plan
    // After a restart or external use the upstream balance may be lower.
    // Keep the lowest response when parallel searches finish out of order.
    const remaining = Number(headers['x-ratelimit-remaining'])
    if (Number.isSafeInteger(remaining) && remaining > 0) {
      if (now() >= observedUntil) {
        observedUntil = now() + HOUR
        providerRemaining = remaining
      } else {
        providerRemaining = Math.min(providerRemaining, remaining)
      }
    }
    if (exhausted || remaining === 0) {
      const retry = Number(headers['retry-after'])
      const seconds = retry > 0 ? Math.min(retry, 3600) : 3600
      pausedUntil = Math.max(pausedUntil, now() + seconds * 1000)
      observedUntil = pausedUntil
    }
  }

  return { availability, reserve, reserveDownload, observe }
}

module.exports = { createQuota, BUSY, MAX_PHOTOS }
