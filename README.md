# Untangle

Follow your curiosity. Find your way back.

A white dotted canvas for bookmarks, emoji, tags, side notes, and connected ideas. Built with React, TypeScript, React Flow, and Motion for React (formerly Framer Motion).

## What works today

- Start with a blank canvas or load the optional example.
- Save HTTP(S) links with a title, emoji, comma-separated tags, and personal notes.
- Add standalone side notes; double-click cards to edit them.
- Pan, zoom, drag, and connect cards using their top/bottom handles. Click a source handle, then a target handle, or drag between them.
- Click a connection to label or remove it. Select cards/connections and press Delete to remove them.
- Search titles, URLs, notes, and tags; unrelated cards dim.
- Autosave to this browser; export/import validated JSON backups.
- Responsive editing and reduced-motion support.

## Run locally

Use Node.js 24 and npm.

```sh
npm ci
npm run dev -- --host 0.0.0.0 --port 3000
```

```sh
npm run lint
npm run build
npx playwright install chromium
npm test
```

To use a preinstalled Chromium executable, set `PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH=/path/to/chromium` when running tests. CI installs Playwright's Chromium automatically.

## Data and limitations

This release is local-first: there is no account, server, cloud synchronization, metadata scraper, or AI service. Data is saved in localStorage under `untangle.board.v1`, scoped to this browser and origin. Clearing browser storage deletes it. Export backups before moving browsers or origins. This is intended for a single active tab; simultaneous tabs can overwrite one another. A save failure displays an alert. An unreadable stored board is not overwritten automatically.

JSON import replaces the canvas after confirmation when it contains cards. Import validates the schema, links, identities, and relationship endpoints; backups are limited to 10 MB, 3,000 nodes and 10,000 edges. Those are defensive input limits, not performance guarantees. Keep initial boards to a few hundred cards. Undo/redo, multiple trails, keyboard-only editing/connection creation, and large-graph performance work are future scope.

Only user-supplied HTTP(S) links open in a new tab with `noopener noreferrer`. The app doesn't fetch bookmarked pages. Google Fonts supplies optional typefaces; system fonts are the fallback. Fonts can be self-hosted for a fully offline deployment.

## Architecture and roadmap

See [implementation phases](docs/PHASES.md) and [system architecture](docs/ARCHITECTURE.md). This repository implements Phase 1. Later phases are intentionally marked planned; they require backend infrastructure and product decisions.
