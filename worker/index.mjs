import { writeFile } from "node:fs/promises";
import { createClient } from "@supabase/supabase-js";
import { fetchMetadata } from "./fetch-metadata.mjs";
const { SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY } = process.env;
if (!SUPABASE_URL || !SUPABASE_SERVICE_ROLE_KEY)
  throw new Error(
    "Set SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY in the worker environment",
  );
const client = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, {
  auth: { persistSession: false, autoRefreshToken: false },
});
let stopping = false;
for (const signal of ["SIGINT", "SIGTERM"])
  process.on(signal, () => {
    stopping = true;
  });
while (!stopping) {
  try {
    const { data, error } = await client.rpc("claim_metadata_job");
    if (error) throw error;
    await writeFile(
      process.env.WORKER_HEARTBEAT_FILE || "/tmp/untangle-worker-heartbeat",
      new Date().toISOString(),
    );
    const job = data?.[0];
    if (!job) {
      await new Promise((r) => setTimeout(r, 2000));
      continue;
    }
    let result = null;
    let failure = null;
    try {
      result = await fetchMetadata(job.url);
    } catch (e) {
      failure = e instanceof Error ? e.message : "Metadata unavailable";
    }
    const finished = await client.rpc("finish_metadata_job", {
      p_workspace: job.workspace_id,
      p_item: job.item_id,
      p_lease: job.lease_id,
      p_result: result,
      p_error: failure,
    });
    if (finished.error) throw finished.error;
    console.log(
      JSON.stringify({
        event: "metadata_finished",
        status: failure ? "retry_or_failed" : "ready",
        accepted: finished.data,
      }),
    );
  } catch {
    console.error(
      JSON.stringify({ event: "metadata_worker_error", retrySeconds: 5 }),
    );
    await new Promise((r) => setTimeout(r, 5000));
  }
}
