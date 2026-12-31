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

1. The user enters their name, main goal, at least one photo topic and up to two optional quotes. Quotes can be edited directly in the form without regenerating the board.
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

The name, main goal, optional quotes and PDF stay in the browser. Only the eight photo topics are
searchable. The server sends distinct queries to Unsplash. Credit links include
the referral parameters. See `client/public/privacy.html` for the visitor policy.

`GET /api/availability` reads in-memory capacity without calling Unsplash. The form
checks when opened, on focus and each visible minute. Capacity is an estimate,
not a reservation. The server rechecks on submission. One instance uses a rolling
hour with a default budget of 50, adjusted to the reported plan. Per IP, allow
12 generation attempts and up to half the plan in searches per hour, five seconds
apart. The browser also counts 12 successful boards per UTC day.

Each distinct topic reserves one search and one possible photo download report.
Misses and duplicate photos release unused report slots. With a fresh 50 requests,
three eight-photo boards with one export each budget 48 requests. Repeated exports
can use additional capacity. When the PDF save starts, the browser asynchronously
posts a signed receipt to `/api/downloads`. It contains only server-validated
Unsplash download links, a random ID and a 24-hour expiry. The server preserves
query parameters, disables redirects and sends one notification per distinct
photo. Reporting is best effort. No retries on network errors, rapid duplicate
requests, invalid or expired receipts, or exhausted capacity. The PDF remains
available even when reporting fails.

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
