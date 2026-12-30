# Vision Board

A full-stack vision board generator that turns personal goals into a downloadable visual collage. Users describe their aspirations, generate an inspiration board with curated imagery, rearrange the layout, and export the final result as a PDF.

## Project Structure

- `client/` - React + Vite frontend
- `server/` - Express backend for secure image fetching

## Key Features

- Guided form for personal goals and life categories
- Dynamic board generation from user input
- Drag-and-drop tile positioning
- PDF export
- Friendly client-side validation
- Server-side image fetching through the Unsplash API
- Graceful API limit messaging when requests are temporarily unavailable
- Unsplash photo credit display
- No authentication or database required

## Tech Stack

### Frontend

- React 19
- Vite
- Axios
- html2canvas
- jsPDF
- CSS

### Backend

- Node.js
- Express
- Axios
- CORS
- dotenv

### External API

- Unsplash API

## How It Works

1. The user fills in their name, main goal, and optional category prompts.
2. The frontend sends the selected categories to the backend.
3. The backend requests one relevant image per category from Unsplash.
4. The frontend renders the collage and allows repositioning the tiles.
5. The user downloads the final board as a PDF.

## Local Setup

### Prerequisites

- Node.js 22.12 or later
- An Unsplash access key

### Backend

Create `server/.env`:

```env
UNSPLASH_ACCESS_KEY=your_unsplash_access_key
PORT=5000
```

Run:

```bash
cd server
npm install
npm run dev
```

### Frontend

For local development, create `client/.env` and use the Vite server on port 5173. Leave this variable unset on Render.

```env
VITE_API_URL=http://localhost:5000
```

Run:

```bash
cd client
npm install
npm run dev
```

## Deployment

The project supports a single-service deployment on Render.

Recommended Render setup:

- Service type: `Web Service`
- Build Command: `npm install && npm run install:all && npm run build`
- Start Command: `npm start`
- Environment variable: `UNSPLASH_ACCESS_KEY`

How it works in production:

- Render runs the frontend build inside `client/`
- Express serves the generated files from `client/dist`
- The same Node service also handles `/api/images`

This keeps the Unsplash key on the server while allowing the app to run behind one Render service and one public URL.

## Privacy and image limits

The browser sends category and caption searches to the server. The server forwards
the searches to Unsplash. The name, main goal and PDF stay in the browser.
The server accepts browser submissions from the Render service URL supplied in
`RENDER_EXTERNAL_URL`. Keep the Unsplash access key in the server environment only.

Each board uses one search per distinct query. A single server instance keeps a
rolling one-hour count in memory, starting at 50 searches and adjusting to the
limit reported by Unsplash. One IP can generate up to 12 boards per hour and
use at most half the search budget, with five seconds between requests.
The browser also counts up to 12 successful boards per UTC day.

A restart clears the in-memory limits. If you add more instances, use a shared
store. Run `npm --prefix server test` to check the limits without using API quota.

## Optional Umami analytics

The public Render site uses the Umami Cloud website ID in `client/src/analytics.js`.
No Render configuration is required. To override the ID, set `VITE_UMAMI_WEBSITE_ID`
and rebuild the client. An explicitly empty value disables analytics. Never put an
API key in a Vite variable. Local and preview hosts do not load the tracker.

In Umami, open Vision Board and select Events. `Board generated` counts a
successful result with at least one matching photo. `PDF download started` counts
a save request after the PDF has been created. Neither event includes form values.
Repeat actions can count more than once. Opt-outs and blocked trackers can reduce
the totals.

## Git Notes

- Do not commit `server/.env`
- Do not commit `node_modules`
- Do not commit build output such as `client/dist`
