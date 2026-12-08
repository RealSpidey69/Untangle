import { createClient } from "@supabase/supabase-js";
import { parseBoard, type Board } from "../model";
const url = import.meta.env.VITE_SUPABASE_URL;
const key = import.meta.env.VITE_SUPABASE_ANON_KEY;
export const supabase = url && key ? createClient(url, key) : null;
export type Metadata = {
  status: "pending" | "running" | "ready" | "failed";
  url: string;
  title?: string;
  description?: string;
  fetchedAt?: string;
  error?: string;
};
export type Snapshot = {
  workspaceId: string;
  revision: number;
  board: Board;
  metadata: Record<string, Metadata>;
};
export type CloudConnection = { userId: string; snapshot: Snapshot };
export function boardText(board: Board) {
  const clean = parseBoard(JSON.stringify(board));
  clean.nodes.sort((a, b) => a.id.localeCompare(b.id));
  clean.edges.sort((a, b) => a.id.localeCompare(b.id));
  return JSON.stringify(clean);
}
export async function readBoard(id: string): Promise<Snapshot> {
  if (!supabase) throw new Error("Cloud is not configured");
  const { data, error } = await supabase.rpc("read_board", { p_workspace: id });
  if (error) throw error;
  return { ...data, board: parseBoard(JSON.stringify(data.board)) };
}
export async function openWorkspace() {
  if (!supabase) throw new Error("Cloud is not configured");
  const { data, error } = await supabase.rpc("ensure_workspace");
  if (error) throw error;
  return readBoard(data);
}
export async function saveBoard(
  id: string,
  revision: number,
  mutation: string,
  board: Board,
) {
  if (!supabase) throw new Error("Cloud is not configured");
  const { data, error } = await supabase.rpc("save_board", {
    p_workspace: id,
    p_revision: revision,
    p_mutation: mutation,
    p_board: JSON.parse(boardText(board)),
  });
  if (error) throw error;
  return Number(data);
}
