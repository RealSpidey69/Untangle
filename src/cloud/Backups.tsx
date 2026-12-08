import { useState } from "react";
import { parseBoard, type Board } from "../model";
import { supabase } from "./client";
export function Backups({
  workspaceId,
  onRestore,
}: {
  workspaceId: string;
  onRestore: (board: Board) => void;
}) {
  const [open, setOpen] = useState(false);
  const [rows, setRows] = useState<{ revision: number; created_at: string }[]>(
    [],
  );
  const [message, setMessage] = useState("");
  async function show() {
    setOpen(true);
    setMessage("Loading backups…");
    if (!supabase) return;
    const { data, error } = await supabase
      .from("board_backups")
      .select("revision,created_at")
      .eq("workspace_id", workspaceId)
      .order("revision", { ascending: false })
      .limit(20);
    if (error) {
      setMessage("Could not load backups. Try again.");
      return;
    }
    setRows(data || []);
    setMessage(data?.length ? "" : "No cloud backups yet.");
  }
  return (
    <>
      <button className="account-button" onClick={() => void show()}>
        Backups
      </button>
      {open && (
        <div className="account-backdrop">
          <section
            className="account-panel backup-panel"
            role="dialog"
            aria-modal="true"
            aria-label="Cloud backups"
          >
            <button
              className="close-account"
              onClick={() => setOpen(false)}
              aria-label="Close backups"
            >
              ×
            </button>
            <h2>Recent cloud backups</h2>
            <p>
              The last 20 saved versions. Restoring creates a new version after
              the canvas saves.
            </p>
            {message && <p role="status">{message}</p>}
            {rows.map((row) => (
              <div className="backup-row" key={row.revision}>
                <span>
                  Version {row.revision}
                  <small>{new Date(row.created_at).toLocaleString()}</small>
                </span>
                <button
                  onClick={async () => {
                    if (
                      !window.confirm(
                        "Replace this canvas with this backup? Export unsynced edits first.",
                      )
                    )
                      return;
                    try {
                      if (!supabase) return;
                      const { data, error } = await supabase
                        .from("board_backups")
                        .select("board")
                        .eq("workspace_id", workspaceId)
                        .eq("revision", row.revision)
                        .single();
                      if (error) throw error;
                      onRestore(parseBoard(JSON.stringify(data.board)));
                      setOpen(false);
                    } catch {
                      setMessage("This backup could not be read.");
                    }
                  }}
                >
                  Restore
                </button>
              </div>
            ))}
          </section>
        </div>
      )}
    </>
  );
}
