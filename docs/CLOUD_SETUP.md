# Phase 2 cloud setup

The code supports Supabase Auth + PostgreSQL + an independent metadata worker. No cloud project was provisioned by this change. Without browser configuration the app stays in local mode.

## 1. Configure a Supabase project

Create or choose a Supabase project. In Auth, enable email/password accounts, require email confirmation, set the password minimum to 12 characters, and set the Site URL and allowed redirect URLs to your app's actual HTTPS URL (localhost is suitable for development). Configure email delivery and provider rate limits before inviting users.

Use the Supabase CLI from the repository root:

```sh
npx supabase login
npx supabase link --project-ref YOUR_PROJECT_REF
npx supabase db push
```

The migration creates private workspaces, graph items (including tags and personal notes), connections, recent backups, and a metadata queue. One workspace is created on the first authenticated load. Users can only read their workspace; all graph writes go through the revision-checked `save_board` RPC. Worker RPCs are restricted to the service role.

## 2. Configure the web app

Copy `.env.example` to `.env` and set:

```dotenv
VITE_SUPABASE_URL=https://YOUR_PROJECT_REF.supabase.co
VITE_SUPABASE_ANON_KEY=YOUR_PUBLIC_ANON_OR_PUBLISHABLE_KEY
```

These two values are public browser configuration. **Never place the service-role secret in a `VITE_*` variable.** Restart Vite after changing them; production builds embed them at build time.

```sh
npm ci
npm run dev -- --host 0.0.0.0 --port 3000
```

Open **Cloud sync**, create an account, confirm the email, and sign in. A new account starts with an empty private cloud canvas. **Copy local canvas** explicitly copies the original browser canvas, asking before replacing cloud content; the local original remains unchanged. JSON import works in either mode.

## 3. Run the metadata worker

In a server-only environment, set:

```dotenv
SUPABASE_URL=https://YOUR_PROJECT_REF.supabase.co
SUPABASE_SERVICE_ROLE_KEY=YOUR_SERVER_ONLY_SERVICE_ROLE_KEY
```

Then run:

```sh
npm run worker
```

This is a long-running Node.js 24 process, separate from the web server. Use a process supervisor or a background-worker service to restart it. It polls the PostgreSQL queue, claims one job with a two-minute lease, fetches the page with a 15-second budget, and records success or schedules a retry. Three attempts are allowed; expired leases can be reclaimed after a crash. Multiple worker instances use `SKIP LOCKED` to avoid claiming the same job.

The fetcher permits HTTP(S) on standard ports only, rejects URL credentials and non-public IP ranges, validates every DNS result and redirect, and pins the selected IP at connection time. It limits HTML to 1 MB and redirects to five. It does not use browser cookies, execute JavaScript, fetch images, or send authentication to bookmarked pages. Use outbound firewall rules blocking private networks as an additional production boundary.

Fetched title/description text appears under **From the page**. It never replaces the user's title, note, or tags. Changing a bookmark URL invalidates its old job; an old lease cannot complete the new job. If the worker is unavailable, bookmarks still save and jobs remain pending.

## 4. Enable account deletion

Deploy the Edge Function and configure the exact web origin, without a trailing slash:

```sh
npx supabase secrets set APP_ORIGIN=https://YOUR_APP_HOST
npx supabase functions deploy delete-account
```

For local development use `APP_ORIGIN=http://localhost:3000` if that is the origin you open. Only one origin is accepted by this function. Supabase supplies the Edge Function's service URL and service-role key. Gateway JWT verification is disabled in `supabase/config.toml` because the handler independently verifies the bearer token with `auth.getUser`, and deletes only that verified account. It never accepts a target user ID from the browser.

**Account → Delete account and cloud data** requires typing DELETE. The database cascades deletion to that account's workspace, items, connections, metadata jobs and recent version backups. The app clears that account's local draft. The original local-mode board is kept; it is separate from the account. Provider-level disaster-recovery backups may retain data according to the configured provider retention policy.

## 5. Verify your configured deployment

- Save on device A, sign in on device B, and verify the same canvas appears.
- Make overlapping edits on two devices: the second stale save must show a conflict, preserving its local draft.
- Stop the worker, save a bookmark, restart the worker, and verify its metadata arrives without changing personal notes.
- Verify a second account cannot read another workspace, including through direct REST/RPC requests.
- Export a JSON backup, restore a recent version, and verify account deletion using a disposable test account.

These are deployment smoke checks. Automated checks already cover the SQL migration in a PostgreSQL engine, worker transport and URL policy, account deletion authorization, and browser flows against a controlled API fixture. A real hosted Supabase project still needs the configuration above.

## Data durability and operational limits

Cloud revisions are saved after a 600 ms idle period. Dirty cloud drafts are also stored locally per account/workspace. A retry reuses the same mutation ID; conflict resolution asks before loading the remote version or replacing it. Other-device changes and metadata refresh every five seconds when the local canvas is clean. The app does not merge simultaneous edits automatically.

**Backups** lists the latest 20 successful graph saves. Restore becomes a new revision; JSON export is always available. These recent revisions are not a substitute for database disaster recovery. Enable and verify the provider's database backups/PITR and retention policy appropriate to the deployment plan.

This phase uses whole-board writes and is intended for personal canvases of a few hundred cards. Shared workspaces, granular collaborative operations, screenshot storage, full-page archiving, and semantic search remain later phases. Startup while fully offline cannot authenticate/load a cloud workspace; after reconnection, unsynced browser drafts can be recovered. Local mode remains available when cloud configuration is absent.

## Upgrading to Phase 3

Run `npx supabase db push` to apply `202612080002_research.sql` before publishing the updated frontend. No new secrets or worker changes are required. The migration preserves existing items and metadata jobs; old clients cannot overwrite new trail/view state. See [Research tools](RESEARCH_TOOLS.md) for version-2 backup migration and controls.

## Upgrading to Phase 4

Run `npx supabase db push` for `202612090001_previews.sql`, then redeploy `delete-account` so account deletion cleans private Storage objects. No new secrets are needed. See [Capture and portability](CAPTURE_AND_PORTABILITY.md) for quotas, upload recovery and hosted smoke checks.
