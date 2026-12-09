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

`src/model.ts` defines board v2 with version 1 migration, card types, URL validation, import validation, and an optional example. `src/cloud/useBoard.ts` owns persistence; `src/App.tsx` coordinates canvas interactions, editing, search and backups. React Flow owns node positions and connection geometry. Motion animates the inner card so it does not compete with canvas transforms. System reduced-motion preferences disable movement.

A card has an ID, position, kind (bookmark or note), title, URL, emoji, text note, and tags. An edge has an ID, source, target and optional relationship label. Deleting a card removes incident edges. Imports reconstruct known fields rather than trusting arbitrary React Flow properties. Persisted data is versioned for future migrations.

No remote page is fetched by the client. Links are validated as HTTP(S); React escapes text content. Canvas and editor changes update one state object; cloud writes use a short debounce. Save failures are visible, and invalid saved data is preserved instead of being overwritten.

## Implemented: optional cloud architecture

```mermaid
flowchart TD
  Web[Web app] --> API[Application API]
  API --> Auth[Supabase Auth and database ownership checks]
  API --> DB[(Supabase PostgreSQL with RLS)]
  API --> Queue[Background queue]
  Queue --> Worker[Node metadata worker with restricted URL policy]
  Worker --> Public[Validated public web destinations]
  Worker --> DB
  Web --> Delete[Account deletion Edge Function]
```

Supabase PostgREST exposes a small database RPC API. `ensure_workspace` creates the signed-in user's private workspace; `read_board` returns graph, revision and metadata in one database snapshot; `save_board` locks the workspace, checks editing permission and revision, validates the graph, and atomically persists items/connections and queues enrichment. Composite foreign keys prevent cross-workspace graph endpoints. Security-definer functions use an empty search path and explicit grants; RLS permits reads for owners and invited members, and direct client writes are revoked.

The current schema stores tags and personal notes in each item's validated JSON data. Named trails and saved views are validated workspace research state. Separate tag catalogs remain future work; Phase 5 adds explicit membership roles. No graph database is needed. Full-text search remains a later optimization; current search runs on the loaded board.

`src/cloud/useBoard.ts` is the repository boundary. Local mode retains the original browser board. Authenticated mode saves canonical graph data with a revision and mutation UUID, serializes in-flight saves, stores account-scoped drafts, and polls for access changes while adopting remote graph changes only when clean. Conflicts preserve local edits and require explicit resolution. Auth state transitions remount the workspace by user/workspace identity; token refresh preserves it.

`metadata_jobs` is the durable queue. Service-role-only claim/finish RPCs use row locks, expiring leases, bounded retries and lease checks. The Node worker validates destination DNS on every redirect and pins the validated IP in the HTTP lookup, with byte/time/redirect limits. Fetched text is stored separately from user fields and rendered as React text. A changed URL invalidates old jobs. Images and full-page archives are not fetched.

`board_backups` retains the last 20 successful graph revisions. A mutation UUID makes retries idempotent within retained history; older retries fail the revision check rather than applying twice. Restore uses the same normal save path. The deletion Edge Function verifies the caller with Supabase Auth before deleting that user's Auth record; foreign keys cascade all associated application data.

Tests cover SQL ownership/RLS, revisions, validation, backup retention, stale leases and queue retries in a PostgreSQL engine; worker DNS/redirect/transport protections; account deletion authorization; local browser interactions; and authenticated browser flows against an API fixture. Live hosted auth, email delivery and deployed worker operation require the smoke checks in [Cloud setup](CLOUD_SETUP.md).

## Phase 3 research state

`src/research/history.ts` manages bounded undo/redo with grouped drag operations. Selection and viewport updates bypass undo; adopting a changed remote graph resets history. `graph.ts` provides intersecting filters, breadth-first related-item expansion and reference cleanup. Deleting cards removes their edge, membership and saved-layout references in the same history action.

`ResearchTools.tsx` provides trails, saved views, a paginated library and keyboard connection forms. Rendering is capped independently of stored data: 250 graph cards, 50 library rows and 25 relationship forms per page. The full board remains available to filters, exports and persistence.

The second database migration adds `workspaces.research`, upgrades card status fields and validates all references before using the existing graph transaction. Research state and full version-2 backups commit atomically with items and connections. Wrapper RPCs retain ownership checks; internal legacy RPCs are revoked from client roles. Existing backups migrate on frontend read.

## Phase 4 capture and files

The extension opens a versioned capture fragment in the app, where it is validated and reviewed before saving. It needs no cloud tokens or broad host permissions. Browser HTML import uses parse5's inert data tree, conservative URL duplicate comparison and an additive merge. Portable ZIP manifests bundle canonical graph data with image bytes; graph-only JSON remains backward-compatible.

Private preview reservations are separate from graph state, keyed by workspace/item and charged even when the card is deleted. Owner-only Storage policies permit inserts only into reserved paths, prohibit overwrite, and enforce private reads/deletes. Phase 5 extends image reads to workspace members while keeping writes owner-only. A trigger locks reservations during object insertion; release checks that the object is absent. The bucket caps individual files at 2 MiB and the reservation RPC caps each personal workspace at 25 slots. Preview completion requires a stored object. Client validation additionally decodes images and bounds dimensions.

Uploads and portable restores cross database/object-store boundaries. Graph saves remain atomic; image failures are explicitly reported with retry and cleanup controls. Account deletion cleans stored objects before removing the Auth user and cascading database rows. No remote website screenshot service is introduced.


## Phase 5 collaboration and discovery

`workspace_members` grants editor/viewer access beside the existing owner. SECURITY DEFINER role helpers avoid recursive RLS; all direct writes remain revoked. Invitation tokens are random, email-bound, expiring and single-use. Only confirmed Auth email addresses can accept them. Shared graph saves retain the existing transactional revision boundary. Comments and bounded activity events are workspace-scoped; actor deletion anonymizes history rather than deleting other owners' research.

The client opens personal or joined workspaces through Account and remounts state on selection. Read-only mode gates mutations, drag, import, undo and preview controls. Access polling continues even with local edits so revoked access hides the canvas. Failed writes preserve drafts; database authorization is authoritative.

The `discovery` Edge Function verifies origin, token and workspace access using the caller's Supabase client. Owner opt-in and atomic usage reservations precede bounded OpenAI requests. Embeddings are calculated transiently for a maximum of 30 cards; no vector database or persistent index is introduced. Suggestions return only validated card IDs, tags and edges. Applying them is a client action through the ordinary board transaction, never a provider-side write.

Worker heartbeat probes, structured logs and owner health summaries expose service problems. Docker builds support static frontend and separate worker deployment. Provider and project monitoring, staged promotion and recovery are documented in [Production rollout](PRODUCTION.md).
