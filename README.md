# C(ross|ode)word Helper

A fast Crossword and Codeword word-pattern solver and Progressive Web App (PWA) backed by an English dictionary (`api/words_dictionary.json`, ~370k words).

## Features

- **Crossword & Codeword modes**:
  - **Blanks (`_`, `.`, `?`)**: match any single letter (e.g. `L__K` → `lack`, `leek`, `look`, `luck`).
  - **Repeated-letter constraints**:
    - Compact single-character constraints using digits or symbols (`L11K` → `leek`, `look`; `r1m1mb1r` → `remember`).
    - Space- or comma-separated multi-digit constraints for 1–26 Codeword puzzles (e.g. `15 19 8 3 6 26 15`).
    - Different constraint tokens enforce distinct letters.
  - **Codeword mode**: additionally guarantees that unknown slots cannot reuse letters already present in the pattern, with an optional **Exclude solved letters** filter for letters already decoded elsewhere in your grid.
- **PWA & Offline Support**: installable web app (`public/manifest.json`, `public/sw.js`) that caches the app shell and previously queried API lookups.
- **Shareable SSR & JSON API**: shareable `/find/<pattern>` URLs render server-side HTML when requested as a document (`Accept: text/html`) and return JSON arrays from `/api/find` (`/api/find.js`).
- **Accessible & Responsive UI**: supports keyboard navigation, screen reader error/status announcements, dark mode (`prefers-color-scheme`), reduced motion, and mobile keyboards.

## Getting Started

Requires **Node.js `>=20`**.

```bash
# Start the local development server (http://localhost:3000)
npm start

# Run syntax checks
npm run check

# Run unit and integration tests
npm test
```

Set `PORT` to run on a different port:

```bash
PORT=8080 npm start
```

## API & Routing

Deployed via `vercel.json`:

- `GET /find/<pattern>` — server-rendered HTML page for a pattern (supports `?mode=codeword&exclude=...`).
- `GET /api/find?pattern=L__K` (or `/api/find.js`) — JSON array of matching words.
  - Query parameters:
    - `pattern` (default: `___`)
    - `mode`: `crossword` (default) or `codeword`
    - `exclude`: optional string of letters `A-Z` to exclude from unknown positions
    - `limit`: optional positive integer maximum number of returned matches
  - Response header `X-Total-Count` reports the total number of matches.

## Library Usage

Both CommonJS (`lib/find.js`) and ESM (`lib/find.mjs`) interfaces are provided:

```js
const { find } = require('./lib/find.js');

const matches = [...find('L11K', ['lack', 'leek', 'look', 'lull'])];
// ['leek', 'look']

const codewordMatches = [
  ...find('1221', ['noon', 'oooo', 'peep'], { mode: 'codeword' })
];
// ['noon', 'peep']
```

## Project Structure

- `lib/find.js` / `lib/find.mjs` — pattern parser, validator, and word matcher
- `api/find.js` — Vercel serverless / Node HTTP handler for JSON API and SSR HTML
- `api/words_dictionary.json` — English word list
- `public/` — static web app (`index.html`, `styles.css`, `app.js`, `sw.js`, `manifest.json`, `images/`)
- `server.js` — zero-dependency local HTTP server matching `vercel.json` rewrites
- `test/` — automated unit and HTTP integration tests using `node:test`

## License

Apache-2.0 — see [LICENSE](LICENSE).
