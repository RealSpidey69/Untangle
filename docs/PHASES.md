# Implementation phases

## Phase 1 — Personal canvas (implemented)

Goal: make collecting and connecting ideas useful without infrastructure setup.

- React + TypeScript application, React Flow canvas, Motion interactions.
- White dot grid, bold card outlines, lime accents, floating action dock.
- Bookmark and note CRUD, emoji, tags including Important, personal notes.
- Card dragging, pan/zoom, labeled connections, connection deletion.
- Search highlighting, browser-local persistence, JSON import/export.
- Reduced-motion styling, mobile editor, build and browser tests, CI.

Acceptance: a user can create, edit, connect, reload, export, restore, and delete research items. No credentials required.

## Phase 2 — Cloud library and reliable enrichment (implemented; requires service configuration)

- Supabase accounts and PostgreSQL-backed workspaces, items with tags, and connections.
- Repository RPCs behind board state; migrate local boards only after explicit user selection.
- Enforce workspace permissions in API and database row-level security.
- Save bookmarks immediately; queue metadata extraction with status and retries.
- Fetch only public HTTP(S) destinations in a restricted worker. Revalidate DNS and every redirect, limit response sizes and timeouts, sanitize output, and preserve user edits.
- Add optimistic updates with revision-based conflict handling, backups, and account deletion/export.

Acceptance: two devices see the same authorized data; one user's data is inaccessible to another; failed enrichment never loses a bookmark. Automated SQL, worker and browser-flow checks cover these boundaries. See [Cloud setup](CLOUD_SETUP.md) to configure Supabase, the worker and deletion function; no hosted services are provisioned by this code change.

## Phase 3 — Research trails and stronger graph tools (implemented)

- Multiple named trails and saved graph views.
- List/library view, tag filters, read-later and archive controls.
- Undo/redo and keyboard-only editing/connection creation.
- Related-item expansion, focused subgraphs, persisted viewport and layout.
- Accessible non-graph alternatives and larger-board performance profiling.

Acceptance: users can resume a trail, navigate relationships without a pointer, recover accidental changes, and retrieve specific links easily. See [Research tools](RESEARCH_TOOLS.md) for controls, migration steps and measured performance.

## Phase 4 — Capture and portability (implemented; cloud previews require migration)

- Browser extension using activeTab permission for explicit saves.
- Browser bookmark HTML import with duplicate review.
- Optional screenshots/previews in object storage, with storage quotas.
- Versioned migration and export compatibility tests.

Acceptance: save a page without copying its URL, and import an existing library without silent data loss. See [Capture and portability](CAPTURE_AND_PORTABILITY.md) for extension installation, duplicate review, private previews, portable archives and deployment requirements.

## Phase 5 — Optional discovery and collaboration (implemented; requires service configuration)

- Semantic search and user-approved tag/connection suggestions.
- Private-by-default workspace invitations and explicit roles.
- Shared trails, comments, change history, and collaborative conflict handling.
- Service monitoring, rate limits, usage budgets, and production rollout.

Acceptance: suggested connections never silently change research; sharing grants only the intended access. SQL permission tests, provider-stub tests and browser flows verify these boundaries. See [Collaboration and discovery](COLLABORATION.md) and the [Production rollout](PRODUCTION.md) runbook.

## Release order

Phases 1–5 are implemented in code. Apply all migrations in order, deploy the Edge Functions and configure the optional AI provider before enabling cloud discovery. Production provisioning and a live-provider smoke test require operator credentials and are not performed by this implementation.
