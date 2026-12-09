import {
  useEffect,
  useRef,
  useState,
  type Dispatch,
  type SetStateAction,
} from "react";
import { supabase, type CloudConnection } from "../cloud/client";
import type { Board } from "../model";
import "./collaboration.css";
import { motion, useReducedMotion } from "motion/react";
type Comment = {
  id: string;
  author_id: string | null;
  item_id: string | null;
  body: string;
  created_at: string;
};
type Event = {
  id: number;
  kind: string;
  created_at: string;
  detail: { revision?: number };
};
type People = {
  members: { userId: string; email: string; role: string }[];
  invites: { id: string; email: string; role: string }[];
};
type Suggestions = {
  tags: { itemId: string; tag: string }[];
  connections: { source: string; target: string; label: string }[];
};
export function Collaboration({
  cloud,
  board,
  setBoard,
  role,
  onFocus,
}: {
  onFocus: (id: string) => void;
  cloud: CloudConnection;
  board: Board;
  setBoard: Dispatch<SetStateAction<Board>>;
  role: string;
}) {
  const [open, setOpen] = useState(false),
    [busy, setBusy] = useState(false),
    [message, setMessage] = useState("");
  const [comments, setComments] = useState<Comment[]>([]),
    [events, setEvents] = useState<Event[]>([]);
  const [people, setPeople] = useState<People>({ members: [], invites: [] });
  const [enabled, setEnabled] = useState(!!cloud.snapshot.aiEnabled),
    [health, setHealth] = useState<{
      aiRequestsToday: number;
      aiDailyLimit: number;
      pendingMetadata: number;
      failedMetadata: number;
    } | null>(null);
  const [suggestions, setSuggestions] = useState<Suggestions>({
    tags: [],
    connections: [],
  });
  const [matches, setMatches] = useState<{ id: string; score: number }[]>([]),
    [code, setCode] = useState("");
  const reducedMotion = useReducedMotion();
  const panelRef = useRef<HTMLElement>(null);
  useEffect(() => {
    if (!open) return;
    const previous = document.activeElement as HTMLElement;
    const panel = panelRef.current;
    panel?.querySelector<HTMLElement>("button")?.focus();
    function keys(e: KeyboardEvent) {
      if (e.key === "Escape") {
        e.preventDefault();
        setOpen(false);
      }
      if (e.key === "Tab") {
        const elements = Array.from(
          panel?.querySelectorAll<HTMLElement>(
            "button:not(:disabled),input:not(:disabled),select:not(:disabled),textarea:not(:disabled),a[href]",
          ) || [],
        );
        const first = elements[0],
          last = elements.at(-1);
        if (e.shiftKey && document.activeElement === first) {
          e.preventDefault();
          last?.focus();
        } else if (!e.shiftKey && document.activeElement === last) {
          e.preventDefault();
          first?.focus();
        }
      }
    }
    document.addEventListener("keydown", keys);
    return () => {
      document.removeEventListener("keydown", keys);
      previous?.focus();
    };
  }, [open]);
  const id = cloud.snapshot.workspaceId,
    owner = role === "owner",
    editable = role !== "viewer";
  async function rpc(name: string, args: Record<string, unknown> = {}) {
    const { data, error } = await supabase!.rpc(name, {
      p_workspace: id,
      ...args,
    });
    if (error) throw error;
    return data;
  }
  async function refresh() {
    const [c, e, snapshot] = await Promise.all([
      supabase!
        .from("workspace_comments")
        .select("*")
        .eq("workspace_id", id)
        .order("created_at", { ascending: false })
        .limit(100),
      supabase!
        .from("workspace_events")
        .select("*")
        .eq("workspace_id", id)
        .order("created_at", { ascending: false })
        .limit(100),
      supabase!.rpc("read_board", { p_workspace: id }),
    ]);
    if (c.error || e.error || snapshot.error)
      throw c.error || e.error || snapshot.error;
    setEnabled(!!snapshot.data.aiEnabled);
    setComments(c.data || []);
    setEvents(e.data || []);
    if (owner) {
      setPeople(await rpc("list_workspace_people"));
      setHealth(await rpc("workspace_health"));
    }
  }
  async function run(action: () => Promise<void>) {
    setBusy(true);
    setMessage("");
    try {
      await action();
    } catch (e) {
      setMessage(
        e instanceof Error
          ? e.message
          : (e as { message?: string }).message || "Request failed. Try again.",
      );
    } finally {
      setBusy(false);
    }
  }
  const title = (itemId: string) =>
    board.nodes.find((n) => n.id === itemId)?.data.title || "Deleted card";
  async function discover(action: string, query: string) {
    const itemIds = board.nodes
      .filter((n) => !n.data.archived)
      .slice(0, 30)
      .map((n) => n.id);
    const { data, error } = await supabase!.functions.invoke("discovery", {
      body: { workspaceId: id, action, query, itemIds },
    });
    if (error) {
      if ("context" in error && error.context instanceof Response) {
        const detail = await error.context.json().catch(() => null);
        throw new Error(detail?.error || error.message);
      }
      throw error;
    }
    if (action === "search") setMatches(data.matches);
    else setSuggestions(data.suggestions);
    setMessage(
      `Analyzed ${data.count} saved cards. ${data.remaining} workspace requests left today.`,
    );
  }
  return (
    <>
      <button
        className="account-button"
        onClick={() => {
          setOpen(true);
          void run(refresh);
        }}
      >
        Share & discover
      </button>
      {open && (
        <div className="account-backdrop">
          <motion.section
            ref={panelRef}
            initial={
              reducedMotion ? false : { opacity: 0, y: 18, rotate: -0.5 }
            }
            animate={{ opacity: 1, y: 0, rotate: 0 }}
            transition={{ type: "spring", stiffness: 340, damping: 28 }}
            className="collaboration-panel"
            role="dialog"
            aria-modal="true"
            aria-label="Share and discover"
          >
            <button
              className="close-account"
              aria-label="Close sharing"
              onClick={() => setOpen(false)}
            >
              ×
            </button>
            <h2>Better together.</h2>
            <p>
              {role} access · Sharing includes this entire workspace: cards,
              notes, trails, images and history.
            </p>
            <button disabled={busy} onClick={() => void run(refresh)}>
              Refresh activity
            </button>
            {owner && (
              <>
                <h3>Invite someone</h3>
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    const f = new FormData(e.currentTarget);
                    void run(async () => {
                      const result = await rpc("create_workspace_invite", {
                        p_email: f.get("email"),
                        p_role: f.get("role"),
                      });
                      setCode(result.token);
                      await refresh();
                    });
                  }}
                >
                  <label>
                    Email
                    <input name="email" type="email" required />
                  </label>
                  <label>
                    Role
                    <select name="role">
                      <option value="viewer">Viewer — read only</option>
                      <option value="editor">
                        Editor — edit cards and comment
                      </option>
                    </select>
                  </label>
                  <button disabled={busy}>Create invitation</button>
                </form>
                {code && (
                  <label>
                    Invitation code — share privately; expires in 7 days
                    <input
                      readOnly
                      value={code}
                      onFocus={(e) => e.target.select()}
                    />
                  </label>
                )}
                {people.members.map((m) => (
                  <div className="collaboration-row" key={m.userId}>
                    <span>{m.email}</span>
                    <select
                      aria-label={`Role for ${m.email}`}
                      value={m.role}
                      disabled={busy}
                      onChange={(e) =>
                        void run(async () => {
                          await rpc("manage_member", {
                            p_user: m.userId,
                            p_role: e.target.value,
                          });
                          await refresh();
                        })
                      }
                    >
                      <option value="viewer">Viewer</option>
                      <option value="editor">Editor</option>
                    </select>
                    <button
                      disabled={busy}
                      onClick={() =>
                        void run(async () => {
                          await rpc("manage_member", {
                            p_user: m.userId,
                            p_role: null,
                          });
                          await refresh();
                        })
                      }
                    >
                      Remove
                    </button>
                  </div>
                ))}
                {people.invites.map((i) => (
                  <div className="collaboration-row" key={i.id}>
                    <span>
                      {i.email} · pending {i.role}
                    </span>
                    <button
                      disabled={busy}
                      onClick={() =>
                        void run(async () => {
                          await rpc("revoke_workspace_invite", {
                            p_invite: i.id,
                          });
                          await refresh();
                        })
                      }
                    >
                      Revoke invitation
                    </button>
                  </div>
                ))}
              </>
            )}
            <h3>Optional AI discovery</h3>
            <p>
              On request, text from up to the first 30 active, saved cards and
              your query are sent to OpenAI. Images are excluded. Suggestions
              only change your canvas when you apply them.
            </p>
            {owner && (
              <label>
                <input
                  type="checkbox"
                  checked={enabled}
                  disabled={busy}
                  onChange={(e) => {
                    const value = e.target.checked;
                    setEnabled(value);
                    void run(async () => {
                      try {
                        await rpc("set_workspace_ai", { p_enabled: value });
                      } catch (error) {
                        setEnabled(!value);
                        throw error;
                      }
                    });
                  }}
                />{" "}
                Allow AI for this workspace
              </label>
            )}
            {!enabled && (
              <p>AI is off. The workspace owner can enable it here.</p>
            )}
            <form
              onSubmit={(e) => {
                e.preventDefault();
                const f = new FormData(e.currentTarget);
                void run(() => discover("search", String(f.get("query"))));
              }}
            >
              <label>
                Search by meaning
                <input
                  name="query"
                  required
                  maxLength={500}
                  placeholder="Ideas about learning through play"
                />
              </label>
              <button disabled={busy || !enabled}>Find related cards</button>
            </form>
            <button
              disabled={busy || !editable || !enabled}
              onClick={() => void run(() => discover("suggest", ""))}
            >
              Suggest tags and connections
            </button>
            {matches.map((m) => (
              <p key={m.id}>
                <button
                  onClick={() => {
                    onFocus(m.id);
                    setOpen(false);
                  }}
                >
                  {title(m.id)}
                </button>{" "}
                · similarity {Math.round(m.score * 100)}%
              </p>
            ))}
            {suggestions.tags.map((t, i) => (
              <div className="collaboration-row" key={`${t.itemId}:${t.tag}`}>
                <span>
                  {title(t.itemId)} → #{t.tag}
                </span>
                <button
                  disabled={!editable}
                  onClick={() => {
                    setBoard((b) => ({
                      ...b,
                      nodes: b.nodes.map((n) =>
                        n.id === t.itemId
                          ? {
                              ...n,
                              data: {
                                ...n.data,
                                tags: [
                                  ...new Set([...n.data.tags, t.tag]),
                                ].slice(0, 50),
                              },
                            }
                          : n,
                      ),
                    }));
                    setSuggestions((s) => ({
                      ...s,
                      tags: s.tags.filter((_, j) => i !== j),
                    }));
                  }}
                >
                  Apply tag
                </button>
              </div>
            ))}
            {suggestions.connections.map((c, i) => (
              <div
                className="collaboration-row"
                key={`${c.source}:${c.target}`}
              >
                <span>
                  {title(c.source)} ↝ {title(c.target)}: {c.label}
                </span>
                <button
                  disabled={!editable}
                  onClick={() => {
                    setBoard((b) =>
                      b.nodes.some((n) => n.id === c.source) &&
                      b.nodes.some((n) => n.id === c.target) &&
                      !b.edges.some(
                        (e) => e.source === c.source && e.target === c.target,
                      )
                        ? {
                            ...b,
                            edges: [
                              ...b.edges,
                              {
                                ...c,
                                id: crypto.randomUUID(),
                                type: "default",
                              },
                            ],
                          }
                        : b,
                    );
                    setSuggestions((s) => ({
                      ...s,
                      connections: s.connections.filter((_, j) => i !== j),
                    }));
                  }}
                >
                  Apply connection
                </button>
              </div>
            ))}
            <h3>Comments</h3>
            {editable && (
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  const f = new FormData(e.currentTarget);
                  const form = e.currentTarget;
                  void run(async () => {
                    await rpc("add_workspace_comment", {
                      p_item: f.get("item") || null,
                      p_body: f.get("body"),
                    });
                    form.reset();
                    await refresh();
                  });
                }}
              >
                <label>
                  Context
                  <select name="item">
                    <option value="">Whole workspace</option>
                    {board.nodes.map((n) => (
                      <option key={n.id} value={n.id}>
                        {n.data.title}
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  Comment
                  <textarea name="body" required maxLength={2000} />
                </label>
                <button disabled={busy}>Add comment</button>
              </form>
            )}
            {comments.map((c) => (
              <article key={c.id}>
                <small>
                  {c.item_id ? title(c.item_id) : "Workspace"} ·{" "}
                  {new Date(c.created_at).toLocaleString()} ·{" "}
                  {c.author_id === cloud.userId ? "You" : "Collaborator"}
                </small>
                <p className="comment-body">{c.body}</p>
                {editable && (owner || c.author_id === cloud.userId) && (
                  <button
                    disabled={busy}
                    onClick={() =>
                      void run(async () => {
                        await rpc("edit_workspace_comment", {
                          p_comment: c.id,
                          p_body: null,
                        });
                        await refresh();
                      })
                    }
                  >
                    Delete comment
                  </button>
                )}
              </article>
            ))}
            <h3>Recent changes</h3>
            <p>
              Latest 100 entries; up to 1,000 are retained. Recent canvas
              versions are available in Backups.
            </p>
            {events.map((e) => (
              <p key={e.id}>
                {e.kind.replaceAll("_", " ")}
                {e.detail.revision
                  ? ` · revision ${e.detail.revision}`
                  : ""} · {new Date(e.created_at).toLocaleString()}
              </p>
            ))}
            {health && (
              <>
                <h3>Workspace health</h3>
                <p>
                  {health.pendingMetadata} link previews queued ·{" "}
                  {health.failedMetadata} failed
                  <br />
                  {health.aiRequestsToday}/{health.aiDailyLimit} AI requests
                  today (UTC)
                </p>
              </>
            )}
            {message && <p role="status">{message}</p>}
          </motion.section>
        </div>
      )}
    </>
  );
}
