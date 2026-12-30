import { useEffect, useMemo, useRef, useState } from 'react'
import axios from 'axios'
import html2canvas from 'html2canvas'
import jsPDF from 'jspdf'
import './App.css'
import boardBackground from './assets/images/board-backround.avif'

const PIN_SVG =
  "data:image/svg+xml;utf8,<svg xmlns='http://www.w3.org/2000/svg' width='44' height='44' viewBox='0 0 44 44'><defs><radialGradient id='g' cx='30%' cy='30%' r='70%'><stop offset='0%' stop-color='%23ffb0a4'/><stop offset='70%' stop-color='%23e35245'/><stop offset='100%' stop-color='%23c53b2f'/></radialGradient></defs><circle cx='22' cy='22' r='11' fill='url(%23g)'/><circle cx='17' cy='17' r='4' fill='rgba(255,255,255,0.6)'/></svg>"

const MAX_INPUT_LEN = 60
const MAX_GENERATIONS_PER_DAY = 12
const MIN_SECONDS_BETWEEN_GENERATIONS = 5

const CATEGORY_FIELDS = [
  { id: 'hobby', label: 'Hobby' },
  { id: 'dreamJob', label: 'Dream Job' },
  { id: 'travel', label: 'Travel Destination' },
  { id: 'health', label: 'Health' },
  { id: 'relationships', label: 'Relationships' },
  { id: 'finance', label: 'Finance' },
  { id: 'learning', label: 'Learning' },
  { id: 'home', label: 'Home' },
  { id: 'adventure', label: 'Adventure' },
  { id: 'creativity', label: 'Creativity' },
]

const CAPTION_FIELDS = [
  { id: 'captionOne', label: 'Caption One' },
  { id: 'captionTwo', label: 'Caption Two' },
]

const API_BASE = import.meta.env.VITE_API_URL || ''
const ERRORS = new Map([
  ['IMAGE_LIMIT', 'Lots of people are creating boards right now! Please come back a little later for more photos. Your entries will stay here while you keep this page open.'],
  ['VISITOR_LIMIT', 'You have reached the hourly limit for this connection. Please try again later.'],
  ['SLOW_DOWN', 'Please wait a few seconds before creating another board.'],
  ['INVALID_BOARD', 'Please check your entries. Use up to 60 characters per field and leave out angle brackets.'],
])

const emptyForm = CATEGORY_FIELDS.reduce(
  (acc, field) => {
    acc[field.id] = ''
    return acc
  },
  { name: '', mainGoal: '', captionOne: '', captionTwo: '' }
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

function App() {
  const [form, setForm] = useState(emptyForm)
  const [generatedCategories, setGeneratedCategories] = useState([])
  const [generatedMeta, setGeneratedMeta] = useState({
    name: '',
    mainGoal: '',
  })
  const [images, setImages] = useState({})
  const [isLoading, setIsLoading] = useState(false)
  const [error, setError] = useState('')
  const [tilePositions, setTilePositions] = useState({})
  const [lastGeneratedAt, setLastGeneratedAt] = useState(0)
  const boardRef = useRef(null)
  const boardInnerRef = useRef(null)
  const dragRef = useRef(null)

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

    const storedCount = Number(localStorage.getItem(getDailyKey()) || '0')
    if (storedCount >= MAX_GENERATIONS_PER_DAY) {
      setError(
        `Daily limit reached (${MAX_GENERATIONS_PER_DAY}). Try again tomorrow.`
      )
      return
    }

    const safeName = cleanInput(form.name)
    const safeMainGoal = cleanInput(form.mainGoal)
    if (!safeName || !safeMainGoal) {
      setError('Please fill in both Name and Main Goal.')
      return
    }

    const categories = CATEGORY_FIELDS.map((field) => ({
      id: field.id,
      label: field.label,
      query: cleanInput(form[field.id]),
    }))
      .concat(
        CAPTION_FIELDS.map((field) => ({
          id: field.id,
          label: cleanInput(form[field.id]),
          query: cleanInput(form[field.id]),
        }))
      )
      .filter((item) => item.query.length > 0)

    if (categories.length === 0) {
      setError('Add at least one category to generate the board.')
      return
    }

    setIsLoading(true)
    try {
      const response = await axios.post(`${API_BASE}/api/images`, {
        categories: categories.map(({ id, query }) => ({ id, query })),
      })
      setGeneratedCategories(categories)
      setGeneratedMeta({ name: safeName, mainGoal: safeMainGoal })
      setImages(response.data.images)
      localStorage.setItem(getDailyKey(), String(storedCount + 1))
      setLastGeneratedAt(now)
    } catch (err) {
      const message = ERRORS.get(err.response?.data?.code)
      setError(message || (err.response?.status === 429
        ? ERRORS.get('IMAGE_LIMIT')
        : 'We could not load your photos right now. Please try again in a little while.'))
    } finally {
      setIsLoading(false)
    }
  }

  const boardLayout = useMemo(() => {
    if (generatedCategories.length === 0) {
      return { tiles: [], credits: [] }
    }

    const imageTiles = generatedCategories.map((item) => ({
      type: 'image',
      id: item.id,
      label: item.label,
      query: item.query,
      image: images[item.id],
      imageUrl: images[item.id]?.url || '',
    }))

    const credits = imageTiles
      .map((tile) => (tile.imageUrl ? tile.image?.credit : null))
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
      { top: '76%', left: '34%', rotate: -2, size: 'small' },
      { top: '76%', left: '66%', rotate: 3, size: 'small' },
      { top: '90%', left: '18%', rotate: -3, size: 'medium' },
      { top: '90%', left: '50%', rotate: 2, size: 'medium' },
      { top: '90%', left: '82%', rotate: -2, size: 'medium' },
      { top: '98%', left: '34%', rotate: 3, size: 'small' },
      { top: '98%', left: '66%', rotate: -3, size: 'small' },
    ]

    const tiles = [...imageTiles].map((tile, index) => ({
      ...tile,
      position: positionMap[index % positionMap.length],
    }))

    return { tiles, credits }
  }, [generatedCategories, images])

  useEffect(() => {
    if (boardLayout.tiles.length === 0) {
      setTilePositions({})
      return
    }

    setTilePositions((prev) => {
      const next = { ...prev }
      boardLayout.tiles.forEach((tile) => {
        if (!next[tile.id]) {
          next[tile.id] = { ...tile.position }
        }
      })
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
      ...boardLayout.tiles.map((tile) => tile.image?.url).filter(Boolean),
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
  }

  return (
    <div className="page">
      <header className="hero">
        <p className="eyebrow">Personal Vision Board Generator</p>
        <h1>Give your goals a place to live.</h1>
        <p className="subhead">
          The Manifestation Effect is the simple idea that seeing your intentions daily
          helps your brain notice opportunities and build habits that align with them.
        </p>
      </header>

      <section className="panel">
        <div className="panel__intro">
          <h2>Start your board</h2>
          <p>
            Fill the categories that feel meaningful. We will fetch one image per
            category and build a clean grid with your name in the center.
          </p>
        </div>

        <form className="board-form" onSubmit={handleGenerate}>
          <div className="form-row">
            <label>
              Name <span>*</span>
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
              Main Goal <span>*</span>
              <input
                type="text"
                name="mainGoal"
                value={form.mainGoal}
                onChange={handleChange}
                placeholder="Your main intention"
                maxLength={MAX_INPUT_LEN}
                required
              />
            </label>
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
                  placeholder={`e.g., ${field.label}`}
                  maxLength={MAX_INPUT_LEN}
                />
              </label>
            ))}
          </div>

          <div className="form-row">
            {CAPTION_FIELDS.map((field) => (
              <label key={field.id}>
                {field.label}
                <input
                  type="text"
                  name={field.id}
                  value={form[field.id]}
                  onChange={handleChange}
                  placeholder="Write any caption you want"
                  maxLength={MAX_INPUT_LEN}
                />
              </label>
            ))}
          </div>

          {error && <p className="form-error" role="alert">{error}</p>}

          <div className="form-actions">
            <button type="submit" disabled={isLoading}>
              {isLoading ? 'Building your board...' : 'Generate Vision Board'}
            </button>
            <p className="privacy-note">
              Your name and main goal stay in this browser. We send categories and
              captions to Unsplash to find photos, so leave out private details.
              We don't store your board. This browser keeps a daily usage count.
            </p>
          </div>
        </form>
      </section>

      <section className="panel">
        <div className="panel__intro">
          <h2>Your vision board</h2>
          <p>Download it as a PDF and keep it close to your daily routine.</p>
        </div>

        <div className="board-wrap">
          {boardLayout.tiles.length === 0 ? (
            <div className="board-placeholder">
              <p>Generate your board to see the collage here.</p>
            </div>
          ) : (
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
                  const hasImage = Boolean(tile.imageUrl)
                  const safeImageUrl = hasImage ? encodeURI(tile.imageUrl) : ''

                  return (
                    <div
                      key={tile.id}
                      className={`tile tile--image tile--${size} ${
                        hasImage ? 'tile--has-image' : ''
                      }`}
                      style={{
                        top,
                        left,
                        transform: `translate(-50%, -50%) rotate(${rotate}deg)`,
                        backgroundImage: hasImage
                          ? `url("${safeImageUrl}"), url("${PIN_SVG}")`
                          : undefined,
                        backgroundSize: hasImage ? 'cover, 22px 22px' : undefined,
                        backgroundPosition: hasImage ? 'center, 50% 6px' : undefined,
                        backgroundRepeat: hasImage ? 'no-repeat, no-repeat' : undefined,
                      }}
                      onPointerDown={(event) => handlePointerDown(event, tile.id)}
                    >
                      {hasImage ? (
                        null
                      ) : (
                        <div className="tile__empty">
                          <p>No image found</p>
                          <span>{tile.query}</span>
                        </div>
                      )}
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
