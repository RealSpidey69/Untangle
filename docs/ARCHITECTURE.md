# System architecture

## Implemented: local-first client

```mermaid
flowchart LR
  UI[React UI and card editor] --> Board[Typed board state]
  Board --> Flow[React Flow canvas]
  Flow --> Motion[Motion card interactions]
  Board --> Storage[Browser localStorage]
  Board --> Export[JSON backup]
  Import[Validated JSON import] --> Board
```

`src/model.ts` defines board v1, card types, URL validation, import validation, and an optional example. `src/App.tsx` owns the board and coordinates canvas interactions, editing, search and backups. React Flow owns node positions and connection geometry. Motion animates the inner card so it does not compete with canvas transforms. System reduced-motion preferences disable movement.

A card has an ID, position, kind (bookmark or note), title, URL, emoji, text note, and tags. An edge has an ID, source, target and optional relationship label. Deleting a card removes incident edges. Imports reconstruct known fields rather than trusting arbitrary React Flow properties. Persisted data is versioned for future migrations.

No remote page is fetched by the client. Links are validated as HTTP(S); React escapes text content. Canvas and editor changes update one state object and save after a short debounce. Save failures are visible, and invalid saved data is preserved instead of being overwritten.

## Planned: cloud architecture

```mermaid
flowchart TD
  Web[Web app] --> API[Application API]
  Extension[Browser extension] --> API
  API --> Auth[Authentication and authorization]
  API --> DB[(PostgreSQL)]
  API --> Queue[Background queue]
  Queue --> Worker[Restricted metadata worker]
  Worker --> Public[Validated public web destinations]
  Worker --> DB
  Worker --> Objects[(Object storage)]
```

Keep the application as a modular monolith with a separately deployed worker. PostgreSQL is sufficient for relationships and full-text search; a graph database is unnecessary initially. The current static frontend can use a server API without a rewrite, or be migrated to a full-stack framework when requirements justify it.

Suggested backend: managed PostgreSQL, Supabase Auth and object storage, and a managed job queue. Provider selection and deployment are deferred. Required entities: workspaces, memberships, items, bookmarks, notes, trails, trail_members, tags, item_tags, connections, graph_views, and graph_positions. Foreign keys and workspace checks must apply to both endpoints of every connection.

API boundaries: item CRUD, connection CRUD, trail membership, search, import/export, metadata job submission and job status. Mutations use idempotency where retried and a revision token for conflict detection. Metadata uses field provenance so fetched values never replace user edits accidentally.

Test boundaries: board validation, persistence and recovery, import/export round trips, graph editing, mobile layout, ownership isolation, URL-fetch isolation, and migration correctness. Backend-specific checks belong to Phase 2; Phase 1 browser tests exercise implemented behavior only.
