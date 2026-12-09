# Untangle

Follow your curiosity. Find your way back.

A white dotted canvas for bookmarks, emoji, tags, side notes, and connected ideas. Built with React, TypeScript, React Flow, and Motion for React (formerly Framer Motion).

## What works today

- Blank canvas, optional example, pan/zoom, draggable cards and labeled connections.
- Bookmark and side-note editing, emojis, tags, notes, and search highlighting.
- Browser-local saving and validated JSON backup/import.
- Optional Supabase email/password accounts and a private cloud workspace.
- Explicit local-to-cloud migration, automatic saving, local draft recovery, and conflict resolution.
- Last 20 cloud versions with restore, plus export and account deletion.
- Durable metadata jobs with bounded retries; safe page fetching without overwriting personal edits.
- Named trails, saved layouts/views, related-card exploration, and a paginated library.
- Combined tag/trail/status filters, reading status and archive controls.
- Undo/redo and keyboard-accessible editing and connection forms.
- Chromium extension capture, browser HTML import with duplicate review, and portable ZIP backups.
- Optional private image previews with enforced reservation quotas and cleanup controls.
- Private workspace invitations with owner/editor/viewer roles, comments and activity history.
- Opt-in semantic search and AI suggestions with explicit approval and bounded request budgets.
- Deployment containers, worker health checks and a production rollout runbook.
- Mobile editing, reduced-motion support, build checks, database tests, browser tests and CI.

## Run locally

Use Node.js 24 and npm. Cloud credentials are optional.

```sh
npm ci
npm run dev -- --host 0.0.0.0 --port 3000
```

For cloud accounts and metadata, follow [Cloud setup](docs/CLOUD_SETUP.md). This includes the database migration, public browser variables, server-only worker credentials, and account-deletion function deployment. No backend credentials are committed.

## Use the canvas

Save a link or add a side note from the dock. Double-click a card to edit. Click a source handle and then a target handle (or drag between them) to connect cards. Click an edge to edit its label. Selected cards/connections can be deleted with Delete. Search dims unrelated items.

Cloud sign-in opens a separate private canvas. Use **Copy local canvas** to migrate explicitly. A stale save shows a conflict with choices to load cloud data or replace it with your preserved edits. Export first if you want to keep both versions. **Backups** restores recent cloud saves.

## Verification

```sh
npm run lint
npm run build
npm run test:server
npx playwright install chromium
npm test
npm run test:cloud
```

`test:server` executes the SQL migration in PGlite (PostgreSQL compiled to WASM) with test Auth roles, checks isolation/atomicity/queue behavior, and tests the worker's URL and HTTP protections plus deletion authorization. Cloud browser tests use a controlled Supabase API fixture; they do not require a real account. For a preinstalled Chromium, set `PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH=/path/to/chromium`.

## Data and current limits

Local-mode data is scoped to this browser and origin under `untangle.board.v1`. Clearing browser storage deletes it; export backups before switching browsers/origins. Cloud drafts are scoped to account/workspace. Browser data is not encrypted by the app. Local-mode simultaneous tabs can overwrite one another; cloud saves use revision checks.

JSON import validates the schema and HTTP(S) links, replaces the canvas after confirmation, and is limited to 10 MB / 3,000 cards / 10,000 edges. Those are input limits, not performance guarantees; keep current canvases to a few hundred cards. Cloud validation also limits field lengths and tags. Metadata fetching uses no login cookies, executes no scripts, and may fail for protected pages without losing bookmarks.

Google Fonts supplies optional typefaces with system fallbacks. Self-host fonts for a fully offline deployment. The library and Connections panel provide keyboard alternatives to graph manipulation. Collaboration and semantic search require the Phase 5 migration and optional discovery function configuration.

See [implementation phases](docs/PHASES.md), [system architecture](docs/ARCHITECTURE.md), and [cloud setup](docs/CLOUD_SETUP.md).

For Phase 3 controls, upgrade instructions and performance results, see [Research tools](docs/RESEARCH_TOOLS.md). Existing Supabase installations must apply the new migration before using this frontend.

Phase 4 instructions: [Capture and portability](docs/CAPTURE_AND_PORTABILITY.md). The extension source is in `extension/`; builds include `dist/untangle-extension.zip`. Private previews require the storage migration and redeployment of the account deletion function.

Phase 5 instructions: [Collaboration and discovery](docs/COLLABORATION.md), including role boundaries and AI data handling. See [Production rollout](docs/PRODUCTION.md) for deployment, monitoring, staging checks and recovery.
