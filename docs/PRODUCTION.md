# Production rollout

The repository contains deployable frontend and worker containers plus Supabase migrations and Edge Functions. No hosted deployment, database migration or paid provider call is performed by the code change. Configure and verify in staging before promoting.

## Release sequence

1. Back up the Supabase database and private storage. Record the currently deployed frontend/worker commit and function versions. Check Auth email confirmation and production redirect URLs.
2. Apply all four `supabase/migrations` files in filename order using your normal Supabase migration workflow. For an existing Phase 4 project, only `202612090002_collaboration.sql` is new. Verify migrations against staging first.
3. Configure `APP_ORIGIN`, `OPENAI_API_KEY` (optional) and optional `AI_CHAT_MODEL` as function secrets. Deploy `delete-account` and `discovery`. The discovery key stays server-side. Keep workspace AI disabled until ready.
4. Build the frontend from repository root:
   ```sh
   docker build --build-arg VITE_SUPABASE_URL --build-arg VITE_SUPABASE_ANON_KEY -t untangle-web .
   ```
   If your build network uses a private CA, pass `--secret id=build_ca,src=/path/to/ca-bundle.pem` to either build. The optional certificate mount is used only for dependency downloads and is not copied into the image. TLS verification stays enabled.

   The two build arguments must be set in the build environment. They are public Supabase client settings, not the service-role key. Serve port 8080 behind HTTPS. Alternatively publish `dist/` on an SPA-capable static host after `npm ci && npm run build` with those variables set.
5. Build the worker with `docker build -f worker/Dockerfile -t untangle-worker .`. Inject `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` at runtime through your secret manager. Use a restart policy and a non-public service with outbound internet access. Lease claiming allows multiple workers, but start with one.
6. Run the smoke checks below using separate test accounts, then promote the same artifact. Roll out AI separately after confirming provider spending limits and response quality.

## Health and alerts

- Frontend: probe `/health.json` every minute; alert after three failures. This checks static serving only, not backend reachability.
- Worker: Docker healthcheck requires a successful queue poll within 90 seconds. The heartbeat is `/tmp/untangle-worker-heartbeat` (override with `WORKER_HEARTBEAT_FILE`). Alert when unhealthy for two minutes. A healthy queue poll does not prove individual destination URLs are fetchable.
- Worker emits JSON `metadata_finished` events with result status and `metadata_worker_error` without bookmark URLs or secrets. Forward stdout/stderr to your hosting logs. Alert on repeated worker errors or a growing pending/failed queue.
- Supabase: monitor database availability/CPU, Auth failures and Edge Function 5xx/429 counts through its dashboard/log drains. Alert on sustained discovery 5xx, and investigate 429s before raising limits. Owner workspace health displays queue/failure counts and daily AI usage; it is not a project-wide monitoring replacement.
- Set an OpenAI project spending cap/budget notification and monitor actual usage. SQL request quotas bound volume, but model prices and tokenization still vary. Keep secrets out of client builds, logs and container images.

## Staging smoke checks

- Owner saves a card and trail; editor accepts the email-bound code, reads and edits it; viewer can read but cannot mutate. A different email cannot accept the code.
- Two editors change the same revision; the second sees conflict controls. Reopening a workspace recovers a browser draft without silently replacing newer remote work.
- Remove a member and verify direct reads/writes fail and their open tab exits the canvas at the next access check.
- Add a comment, inspect activity, upload an owner preview and check a member can read it. Verify another workspace cannot read the image.
- Enable AI on a test workspace, perform one search and one suggestion, confirm no card changes until Apply, then disable AI and verify further calls fail. This step incurs provider usage.
- Confirm `/health.json`, worker health and a completed metadata job. Test account deletion and backup recovery on disposable accounts.

## Recovery

For a frontend-only problem, redeploy the previous artifact; the migration preserves existing graph RPC signatures. Old clients do not expose sharing controls, but server permissions still apply. Disable AI with the owner setting if the provider fails; collecting and browsing remain available. Stop the worker temporarily if enrichment is unhealthy; its durable leases recover on restart.

Do not drop collaboration tables or restore a pre-migration database while users are writing. For a database rollback, pause writes, take a current backup, assess shared data created since deployment, and restore through the database provider's documented recovery process. Reconcile any browser drafts explicitly. Retained graph snapshots are application recovery aids, not complete disaster-recovery backups.

## Validation commands

```sh
npm ci
npm run lint
npm run build
npm run test:server
npx playwright install chromium
npm test
npm run test:cloud
```

SQL tests execute migrations in PostgreSQL WASM with Auth/Storage stubs. Browser cloud tests mock Supabase transport. Provider tests use stubs and incur no API cost. These checks do not replace the staging smoke checks against actual Supabase, storage, mail delivery and OpenAI. Container configuration also requires validation on the target runtime.
