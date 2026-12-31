import { useEffect, useMemo, useRef, useState } from 'react'
import axios from 'axios'
import html2canvas from 'html2canvas'
import jsPDF from 'jspdf'
import { trackEvent } from './analytics'
import './App.css'
import boardBackground from './assets/images/board-backround.avif'

const PIN_SVG =
  "data:image/svg+xml;utf8,<svg xmlns='http://www.w3.org/2000/svg' width='44' height='44' viewBox='0 0 44 44'><defs><radialGradient id='g' cx='30%' cy='30%' r='70%'><stop offset='0%' stop-color='%23ffb0a4'/><stop offset='70%' stop-color='%23e35245'/><stop offset='100%' stop-color='%23c53b2f'/></radialGradient></defs><circle cx='22' cy='22' r='11' fill='url(%23g)'/><circle cx='17' cy='17' r='4' fill='rgba(255,255,255,0.6)'/></svg>"

const MAX_INPUT_LEN = 60
const MAX_GENERATIONS_PER_DAY = 12
const MIN_SECONDS_BETWEEN_GENERATIONS = 5

const CATEGORY_FIELDS = [
  { id: 'hobby', label: 'Hobby', example: 'e.g. Pottery' },
  { id: 'dreamJob', label: 'Dream Job', example: 'e.g. Architect' },
  { id: 'travel', label: 'Travel Destination', example: 'e.g. Amalfi Coast' },
  { id: 'health', label: 'Health', example: 'e.g. Morning yoga' },
  { id: 'relationships', label: 'Relationships', example: 'e.g. Family dinners' },
  { id: 'finance', label: 'Finance', example: 'e.g. A new home' },
  { id: 'learning', label: 'Learning', example: 'e.g. Playing piano' },
  { id: 'adventure', label: 'Adventure', example: 'e.g. Alpine hike' },
]

const QUOTE_FIELDS = [
  { id: 'motivation', label: 'Motivation quote', example: 'e.g. Take one small step today',
    position: { top: '86%', left: '19%', rotate: -3 } },
  { id: 'mindset', label: 'Mindset quote', example: 'e.g. I can learn as I go',
    position: { top: '86%', left: '81%', rotate: 3 } },
]

const API_BASE = import.meta.env.VITE_API_URL || ''
const ERRORS = new Map([
  ['IMAGE_LIMIT', 'So many dreams are taking shape right now! We’ve reached our hourly photo limit. Please try again in about an hour.'],
  ['VISITOR_LIMIT', 'This connection has reached its hourly limit. Please try again in about an hour.'],
  ['DAILY_LIMIT', 'You’ve reached today’s board limit on this device. Please come back tomorrow.'],
  ['UNAVAILABLE', 'Photos are temporarily unavailable. Please try again a little later.'],
  ['SLOW_DOWN', 'Please wait a few seconds before creating another board.'],
  ['INVALID_BOARD', 'Please check your entries. Use up to 60 characters per field and leave out angle brackets.'],
])

const emptyForm = [...CATEGORY_FIELDS, ...QUOTE_FIELDS].reduce(
  (acc, field) => {
    acc[field.id] = ''
    return acc
  },
  { name: '', mainGoal: '' }
)

const cleanInput = (value) => {
  if (!value) return ''
  return String(value)
    .replace(/[<>]/g, '')
    .replace(/[`~^]/g, '')
    .replace(/[\r\n\t]/g, ' ')
    .replace(/\s{2,}/g, ' ')
    .trim()
    .slice(0, MAX_INPUT_LEN)
}

const getDailyKey = () => {
  const today = new Date()
  const dayKey = today.toISOString().slice(0, 10)
  return `vision-board-count-${dayKey}`
}

function dailyCount() {
  try {
    return Number(localStorage.getItem(getDailyKey()) || 0)
  } catch {
    return 0
  }
}

function App() {
  const [form, setForm] = useState(emptyForm)
  const [imageTiles, setImageTiles] = useState([])
  const [generatedMeta, setGeneratedMeta] = useState({
    name: '',
    mainGoal: '',
  })
  const [isLoading, setIsLoading] = useState(false)
  const [availability, setAvailability] = useState(null)
  const [error, setError] = useState('')
  const [tilePositions, setTilePositions] = useState({})
  const [lastGeneratedAt, setLastGeneratedAt] = useState(0)
  const boardRef = useRef(null)
  const boardInnerRef = useRef(null)
  const dragRef = useRef(null)

  // This reads the local server budget only. It never searches Unsplash.
  useEffect(() => {
    const controller = new AbortController()
    let pending = false
    const check = async () => {
      if (pending || document.hidden) return
      pending = true
      try {
        const { data } = await axios.get(`${API_BASE}/api/availability`, {
          signal: controller.signal, timeout: 6000,
        })
        if (Number.isInteger(data.maxPhotos)) setAvailability(data)
      } catch (err) {
        if (err.response?.data?.code === 'UNAVAILABLE') {
          setAvailability({ maxPhotos: 0, code: 'UNAVAILABLE' })
        }
        // A failed status check alone should not prevent a normal submission.
      } finally {
        pending = false
      }
    }
    check()
    window.addEventListener('focus', check)
    const timer = setInterval(check, 60000)
    return () => {
      controller.abort()
      window.removeEventListener('focus', check)
      clearInterval(timer)
    }
  }, [])

  const categories = CATEGORY_FIELDS
    .map(({ id }) => ({ id, query: cleanInput(form[id]) }))
    .filter(({ query }) => query.length > 0)
  const dailyLimit = dailyCount() >= MAX_GENERATIONS_PER_DAY
  const maxPhotos = dailyLimit ? 0 : availability?.maxPhotos ?? CATEGORY_FIELDS.length
  const searches = new Set(categories.map(({ query }) => query.toLowerCase())).size
  const overLimit = searches > maxPhotos
  const limitNotice = maxPhotos === 0
    ? ERRORS.get(dailyLimit ? 'DAILY_LIMIT' : availability?.code)
    : maxPhotos < CATEGORY_FIELDS.length
      ? `We’re almost at our hourly limit. Choose ${maxPhotos === 1 ? 'one photo topic' : `up to ${maxPhotos} photo topics`} now, or come back in about an hour for a full board.`
      : ''

  const handleChange = (event) => {
    const { name, value } = event.target
    setForm((prev) => ({ ...prev, [name]: value }))
  }

  const handleGenerate = async (event) => {
    event.preventDefault()
    setError('')

    const now = Date.now()
    if (now - lastGeneratedAt < MIN_SECONDS_BETWEEN_GENERATIONS * 1000) {
      setError(
        `Please wait ${MIN_SECONDS_BETWEEN_GENERATIONS} seconds between generations.`
      )
      return
    }

    if (maxPhotos === 0 || overLimit) return

    const safeName = cleanInput(form.name)
    const safeMainGoal = cleanInput(form.mainGoal)
    if (!safeName || !safeMainGoal) {
      setError('Please fill in both Name and Main Goal.')
      return
    }

    if (categories.length === 0) {
      setError('Add at least one photo topic to generate the board.')
      return
    }

    setIsLoading(true)
    try {
      const response = await axios.post(`${API_BASE}/api/images`, { categories })
      const matches = categories
        .map(({ id }) => ({ id, image: response.data.images[id] }))
        .filter(({ image }) => image?.url)

      setLastGeneratedAt(now)
      if (!matches.length) {
        setError('We couldn’t find photos for those words. Try a simpler description.')
        return
      }

      const sameLayout = matches.length === imageTiles.length &&
        matches.every(({ id }, index) => id === imageTiles[index].id)
      if (!sameLayout) setTilePositions({})
      setImageTiles(matches)
      setGeneratedMeta({
        name: safeName, mainGoal: safeMainGoal, receipt: response.data.receipt,
      })
      trackEvent('Board generated')
      try {
        localStorage.setItem(getDailyKey(), String(dailyCount() + 1))
      } catch {
        // Server limits still apply when browser storage is disabled.
      }
    } catch (err) {
      const code = err.response?.data?.code
      if (err.response?.status === 429 && code !== 'SLOW_DOWN') {
        setAvailability({
          maxPhotos: err.response.data?.maxPhotos ?? 0,
          code: code === 'VISITOR_LIMIT' ? code : 'IMAGE_LIMIT',
        })
        return
      }
      const message = ERRORS.get(code)
      setError(message || 'We could not load your photos right now. Please try again in a little while.')
    } finally {
      setIsLoading(false)
    }
  }

  const boardLayout = useMemo(() => {
    const credits = imageTiles
      .map(({ image }) => image.credit)
      .filter(Boolean)
      .map((credit, index) => ({ ...credit, id: `${credit.photoUrl}-${index}` }))

    const positionMap = [
      { top: '30%', left: '18%', rotate: -4, size: 'medium' },
      { top: '30%', left: '82%', rotate: 3, size: 'medium' },
      { top: '44%', left: '34%', rotate: -2, size: 'small' },
      { top: '44%', left: '66%', rotate: 2, size: 'small' },
      { top: '60%', left: '18%', rotate: 2, size: 'medium' },
      { top: '60%', left: '50%', rotate: -3, size: 'medium' },
      { top: '60%', left: '82%', rotate: 2, size: 'medium' },
      { top: '80%', left: '50%', rotate: -2, size: 'small' },
    ]

    const tiles = imageTiles.map((tile, index) => ({
      ...tile,
      position: positionMap[index % positionMap.length],
    }))

    return { tiles, credits }
  }, [imageTiles])

  useEffect(() => {
    if (boardLayout.tiles.length === 0) {
      setTilePositions({})
      return
    }

    setTilePositions((prev) => {
      const next = { ...prev }
      for (const tile of [...boardLayout.tiles, ...QUOTE_FIELDS]) {
        if (!next[tile.id]) {
          next[tile.id] = { ...tile.position }
        }
      }
      return next
    })
  }, [boardLayout.tiles])

  const clamp = (value, min, max) => Math.max(min, Math.min(max, value))

  const handlePointerDown = (event, tileId) => {
    if (!boardInnerRef.current) return

    const bounds = boardInnerRef.current.getBoundingClientRect()
    const current = tilePositions[tileId]
    if (!current) return

    dragRef.current = {
      id: tileId,
      startX: event.clientX,
      startY: event.clientY,
      startTop: parseFloat(current.top),
      startLeft: parseFloat(current.left),
      bounds,
    }

    event.currentTarget.setPointerCapture(event.pointerId)
  }

  const handlePointerMove = (event) => {
    if (!dragRef.current) return

    const { id, startX, startY, startTop, startLeft, bounds } = dragRef.current
    const dx = event.clientX - startX
    const dy = event.clientY - startY
    const nextLeft = clamp(startLeft + (dx / bounds.width) * 100, 5, 95)
    const nextTop = clamp(startTop + (dy / bounds.height) * 100, 8, 95)

    setTilePositions((prev) => ({
      ...prev,
      [id]: { ...prev[id], top: `${nextTop}%`, left: `${nextLeft}%` },
    }))
  }

  const handlePointerUp = () => {
    dragRef.current = null
  }

  const handleDownload = async () => {
    if (!boardRef.current) return

    const assetUrls = [
      boardBackground,
      ...boardLayout.tiles.map((tile) => tile.image.url),
    ]

    await Promise.all(
      assetUrls.map(
        (url) =>
          new Promise((resolve) => {
            const img = new Image()
            img.crossOrigin = 'anonymous'
            img.onload = resolve
            img.onerror = resolve
            img.src = url
          })
      )
    )

    const canvas = await html2canvas(boardRef.current, {
      scale: 2,
      backgroundColor: null,
      useCORS: true,
      allowTaint: false,
      imageTimeout: 15000,
    })
    const imgData = canvas.toDataURL('image/png')

    const pdf = new jsPDF({
      orientation: canvas.width >= canvas.height ? 'l' : 'p',
      unit: 'px',
      format: [canvas.width, canvas.height],
    })

    pdf.addImage(imgData, 'PNG', 0, 0, canvas.width, canvas.height)
    pdf.save('vision-board.pdf')
    trackEvent('PDF download started')
    if (generatedMeta.receipt) {
      // The PDF is already saved. Never wait for the provider to acknowledge it.
      fetch(`${API_BASE}/api/downloads`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ receipt: generatedMeta.receipt }),
        keepalive: true,
      }).catch(() => {})
    }
  }

  return (
    <div className="page">
      <header className="hero">
        <h1>Vision Board</h1>
        <svg className="flourish" viewBox="0 0 300 45" fill="none" aria-hidden="true">
          <path d="M3 24Q48 18 125 22Q60 22 6 26Z M174 22Q244 17 298 23Q244 21 175 25Z" fill="currentColor" />
          <path d="M148 40C145 31 128 4 138 5C144 5 148 15 149 21C154 11 165 -1 168 5C172 13 153 29 147 41"
            stroke="currentColor" strokeWidth="3.4" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
        <p>
          Choosing photos can help you get clear on what you want.
          Each time you see your board, ask yourself, <em>&ldquo;What&rsquo;s one small step I can take today?&rdquo;</em>
        </p>
      </header>

      <section className="panel paper" aria-label="Create a vision board">
        <form className="board-form" onSubmit={handleGenerate}>
          {limitNotice && (
            <p className="capacity-note" role="status">
              {limitNotice} Your entries will stay here while this page is open.
            </p>
          )}
          <h2>About you</h2>
          <div className="form-row">
            <label>
              <span>Name <b>*</b></span>
              <input
                type="text"
                name="name"
                value={form.name}
                onChange={handleChange}
                placeholder="Your name"
                maxLength={MAX_INPUT_LEN}
                required
              />
            </label>
            <label>
              <span>Main Goal <b>*</b></span>
              <input
                type="text"
                name="mainGoal"
                value={form.mainGoal}
                onChange={handleChange}
                placeholder="What do you want to achieve?"
                maxLength={MAX_INPUT_LEN}
                required
              />
            </label>
          </div>

          <div className="inspiration">
            <h2>Your inspiration</h2>
            <p>Choose at least one photo topic. We’ll add a photo for each match.</p>
          </div>
          <div className="form-grid">
            {CATEGORY_FIELDS.map((field) => (
              <label key={field.id}>
                {field.label}
                <input
                  type="text"
                  name={field.id}
                  value={form[field.id]}
                  onChange={handleChange}
                  placeholder={field.example}
                  maxLength={MAX_INPUT_LEN}
                />
              </label>
            ))}
          </div>

          <div className="form-row">
            {QUOTE_FIELDS.map(({ id, label, example }) => (
              <label key={id}>
                {label} (optional)
                <input
                  type="text"
                  name={id}
                  dir="auto"
                  value={form[id]}
                  onChange={handleChange}
                  placeholder={example}
                  maxLength={MAX_INPUT_LEN}
                />
              </label>
            ))}
          </div>

          {overLimit ? (
            <p className="form-error" role="alert">{limitNotice}</p>
          ) : error && <p className="form-error" role="alert">{error}</p>}

          <div className="form-actions">
            <button type="submit" disabled={isLoading || !maxPhotos || overLimit}>
              <svg width="22" height="22" viewBox="0 0 24 24" aria-hidden="true" fill="currentColor">
                <path d="M10 3C11 10 12 12 19 13C12 14 11 16 10 23C9 16 8 14 1 13C8 12 9 10 10 3ZM19 0Q19 5 24 5Q19 5 19 10Q19 5 14 5Q19 5 19 0ZM19 16Q19 19 22 19Q19 19 19 22Q19 19 16 19Q19 19 19 16Z" />
              </svg>
              {isLoading ? 'Building your board...' : 'Generate Vision Board'}
            </button>
            <p className="privacy-note">
              Your name, main goal and quotes stay on your device. We don’t save your board.{' '}
              <a href="/privacy.html" target="_blank" rel="noopener noreferrer">Privacy policy</a>
            </p>
          </div>
        </form>
      </section>

      <section className="panel result" hidden={!boardLayout.tiles.length}>
        <div className="panel__intro">
          <h2>Your vision board</h2>
          <p>Drag photos and quotes into place, then download your board as a PDF.</p>
        </div>

        <div className="board-wrap">
          {boardLayout.tiles.length > 0 && (
            <div
              className="board"
              ref={boardRef}
            >
              <img className="board-bg" src={boardBackground} alt="" aria-hidden="true" />
              <div
                className="board-inner"
                ref={boardInnerRef}
                onPointerMove={handlePointerMove}
                onPointerUp={handlePointerUp}
                onPointerLeave={handlePointerUp}
              >
                <div className="board-name">
                  <img className="pin" src={PIN_SVG} alt="" aria-hidden="true" />
                  <p className="tile__name">{generatedMeta.name}</p>
                  <p className="tile__goal">{generatedMeta.mainGoal}</p>
                </div>

                {boardLayout.tiles.map((tile) => {
                  const { top, left, rotate, size } =
                    tilePositions[tile.id] || tile.position
                  const safeImageUrl = encodeURI(tile.image.url)

                  return (
                    <div
                      key={tile.id}
                      className={`tile tile--image tile--${size} tile--has-image`}
                      style={{
                        top,
                        left,
                        transform: `translate(-50%, -50%) rotate(${rotate}deg)`,
                        backgroundImage: `url("${safeImageUrl}"), url("${PIN_SVG}")`,
                        backgroundSize: 'cover, 22px 22px',
                        backgroundPosition: 'center, 50% 6px',
                        backgroundRepeat: 'no-repeat, no-repeat',
                      }}
                      onPointerDown={(event) => handlePointerDown(event, tile.id)}
                    />
                  )
                })}

                {QUOTE_FIELDS.map(({ id, position }) => {
                  const quote = cleanInput(form[id])
                  if (!quote) return null
                  const { top, left, rotate } = tilePositions[id] || position
                  return (
                    <div
                      key={id}
                      className="tile tile--caption"
                      style={{ top, left, transform: `translate(-50%, -50%) rotate(${rotate}deg)` }}
                      onPointerDown={(event) => handlePointerDown(event, id)}
                    >
                      <p dir="auto" className={quote.length > 36 ? 'long-quote' : undefined}>{quote}</p>
                    </div>
                  )
                })}
              </div>
            </div>
          )}
        </div>

        <button
          type="button"
          className="secondary"
          onClick={handleDownload}
          disabled={boardLayout.tiles.length === 0}
        >
          Download PDF
        </button>

        {boardLayout.credits.length > 0 && (
          <div className="credits">
            <p>Photo credits:</p>
            <ul>
              {boardLayout.credits.map((credit) => (
                <li key={credit.id}>
                  Photo by{' '}
                  <a href={credit.profileUrl} target="_blank" rel="noreferrer">
                    {credit.name}
                  </a>{' '}
                  on{' '}
                  <a href={credit.photoUrl} target="_blank" rel="noreferrer">
                    Unsplash
                  </a>
                </li>
              ))}
            </ul>
          </div>
        )}
      </section>

      <footer className="site-credit">
        <span>Created by <strong>Rebecca Blum</strong></span>
      </footer>
    </div>
  )
}

export default App
