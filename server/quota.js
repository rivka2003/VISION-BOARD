const HOUR = 60 * 60 * 1000
const BUSY = 'IMAGE_LIMIT'
const PERSONAL = 'VISITOR_LIMIT'

// For one Render instance. Reserve all searches before starting any HTTP calls.
function createQuota(now = Date.now) {
  let limit = 50 // Unsplash demo default until we receive the actual plan limit.
  let pausedUntil = 0
  let boards = []

  function reserve(ip, cost) {
    const time = now()
    boards = boards.filter((board) => board.time > time - HOUR)
    const total = (items) => items.reduce((sum, item) => sum + item.cost, 0)
    if (time < pausedUntil || total(boards) + cost > limit) return BUSY

    const mine = boards.filter((board) => board.ip === ip)
    if (mine.length >= 12 || total(mine) + cost > Math.ceil(limit / 2)) return PERSONAL
    if (mine.length && time - mine.at(-1).time < 5000) return 'SLOW_DOWN'
    boards.push({ time, ip, cost })
    return null
  }

  function observe(headers = {}, exhausted = false) {
    const plan = Number(headers['x-ratelimit-limit'])
    if (Number.isSafeInteger(plan) && plan > 0) limit = plan
    if (exhausted || headers['x-ratelimit-remaining'] === '0') {
      const retry = Number(headers['retry-after'])
      const seconds = retry > 0 ? Math.min(retry, 3600) : 60
      pausedUntil = Math.max(pausedUntil, now() + seconds * 1000)
    }
  }

  return { reserve, observe }
}

module.exports = { createQuota, BUSY }
