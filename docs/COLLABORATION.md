# Collaboration and optional discovery

Phase 5 adds private workspace collaboration. Local canvases continue to work without an account, AI key or cloud service.

## Sharing

Open **Share & discover** in a cloud workspace. Owners create invitations for a specific email and select **viewer** or **editor**. Share the generated code privately; Untangle does not send email. Recipients sign in, verify the invited email and paste the code under **Account → Join workspace**. Codes expire after seven days, are single-use and rotate when reissued. A workspace supports 20 collaborators and 20 outstanding invitations.

| Role | Read/export workspace | Edit cards, trails, views and comments | Invite/manage members, AI setting, image storage |
| --- | --- | --- | --- |
| Owner | Yes | Yes | Yes |
| Editor | Yes | Yes | No |
| Viewer | Yes | No | No |

Sharing grants access to the **whole workspace**, including all trails, archived cards, notes, image previews, recent backups, comments and activity. A trail is an organizational filter, not a separate permission boundary. One personal workspace belongs to each account; Account lists personal and joined workspaces. Ownership transfer and anonymous/public links are not supported.

Access is enforced by PostgreSQL RLS and guarded RPCs, not just hidden buttons. Removing a member blocks new reads and writes immediately. Open clients check access every five seconds. Previously downloaded data cannot be recalled; existing signed image URLs last up to ten minutes. Unsynced local drafts remain on that browser; use trusted devices and remove browser site data when finished on a shared device.

Comments can reference a card or the workspace. Editors can delete their own comments; owners can remove any comment. The database also supports author-only comment editing. A workspace holds up to 1,000 comments. The panel displays the latest 100 comments and activity entries; up to 1,000 activity events and 20 graph backups are retained. Graph events record counts and revision numbers, not full comment text. Deleting a referenced card retains its discussion with a “Deleted card” label.

## Concurrent edits

Updates use an atomic workspace revision and idempotent mutation ID. A stale client receives a conflict instead of silently replacing newer changes. Export your edits, then load the remote version or explicitly replace it. Recent cloud versions remain in Backups. This is polling with explicit whole-canvas conflict resolution, not character-level co-editing or live cursors. Shared trails and saved views use the same revision boundary as cards and connections.

## AI discovery

AI is disabled by default. Only an owner can enable it. Every request is explicit; it sends the query and up to the first 30 active cards from the current canvas to OpenAI, truncated to 1,200 characters each. Those cards must already be saved. Text includes title, tags, notes and URL; images are never sent. Search is scoped to this subset, not the entire workspace. Reopen the panel after another member changes AI settings; the server always checks the current setting.

**Find related cards** uses `text-embedding-3-small` and cosine similarity. Scores measure similarity, not confidence or truth. **Suggest tags and connections** uses `gpt-4.1-mini` by default. The server validates card IDs and bounds the results. Each suggestion requires **Apply** and goes through normal save/conflict/undo handling. Provider output cannot execute tools or write the database.

No embeddings or provider responses are persisted by the server. Provider data handling follows the operator's OpenAI API settings. Do not enable AI for research you do not want sent to that provider.

Limits are atomic: 10 attempts per workspace/day, 20 per account/day, 100 per project/day, and 3 per account/minute. Daily windows use UTC. Failed provider attempts consume a reserved request, preventing retry loops from bypassing budgets. These are request budgets, not exact dollar caps; also set provider spending controls. Graph saves are limited to 120/account/minute, invitations to 20/account/hour and comments to 30/account/minute.

## Setup

1. Apply `202612090002_collaboration.sql` after the three existing migrations. It extends read policies, replaces graph authorization with membership checks, and keeps image writes owner-only.
2. Set `APP_ORIGIN` to the exact HTTPS frontend origin for both Edge Functions. Set `OPENAI_API_KEY` only as a Supabase function secret; optionally set `AI_CHAT_MODEL` to an approved JSON-output-capable model. Never use a `VITE_` prefix for provider or service-role keys.
3. Deploy `discovery`. Its platform JWT check is disabled in config because the handler explicitly calls `auth.getUser()` before reading data. It uses the caller's token and anon key, never the service-role key.
4. Deploy the new frontend, keeping AI off until a staging search and suggestion have been reviewed. Missing provider configuration returns an unavailable response without reserving usage.

The owner panel shows metadata queue/failure counts and daily AI usage. See [Production rollout](PRODUCTION.md) for health probes, logs, deployment and recovery.
