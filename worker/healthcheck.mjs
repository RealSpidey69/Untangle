import { stat } from "node:fs/promises";
try {
  const heartbeat = await stat(
    process.env.WORKER_HEARTBEAT_FILE || "/tmp/untangle-worker-heartbeat",
  );
  process.exit(Date.now() - heartbeat.mtimeMs < 90000 ? 0 : 1);
} catch {
  process.exit(1);
}
