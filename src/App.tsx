import { useCallback, useRef, useState, type ReactNode } from "react";
import {
  ReactFlow,
  ReactFlowProvider,
  Background,
  Controls,
  Handle,
  Position,
  addEdge,
  applyNodeChanges,
  applyEdgeChanges,
  useReactFlow,
  type NodeProps,
  type Connection,
} from "@xyflow/react";
import { MotionConfig, motion } from "motion/react";
import {
  Plus,
  Search,
  ArrowUpRight,
  StickyNote,
  Download,
  Upload,
  X,
  Trash2,
  Sparkles,
  MousePointer2,
} from "lucide-react";
import "@xyflow/react/dist/style.css";
import "./App.css";
import { Backups } from "./cloud/Backups";
import { Account } from "./cloud/Account";
import { useBoard } from "./cloud/useBoard";
import type { CloudConnection } from "./cloud/client";
import {
  exampleBoard,
  parseBoard,
  safeUrl,
  storageKey,
  type Card,
  type CardData,
} from "./model";

function CardNode({ data, selected }: NodeProps<Card>) {
  return (
    <motion.article
      className={`idea-card ${data.kind} ${selected ? "selected" : ""}`}
      initial={{ opacity: 0, scale: 0.92 }}
      animate={{ opacity: 1, scale: 1 }}
      whileHover={{ y: -3 }}
      transition={{ type: "spring", stiffness: 380, damping: 25 }}
    >
      <Handle
        type="target"
        position={Position.Top}
        aria-label="Connect to this card"
      />
      <div className="card-top">
        <span className="emoji">{data.emoji}</span>
        <span className="card-type">
          {data.kind === "note" ? "SIDE NOTE" : "BOOKMARK"}
        </span>
        {data.url && (
          <a
            className="nodrag"
            href={safeUrl(data.url) || undefined}
            target="_blank"
            rel="noopener noreferrer"
            aria-label={`Open ${data.title}`}
          >
            <ArrowUpRight size={18} />
          </a>
        )}
      </div>
      <h2>{data.title}</h2>
      {data.url && <div className="domain">{new URL(data.url).hostname}</div>}
      {data.note && <p>{data.note}</p>}
      {data.metadata && (
        <div className="metadata-preview">
          {data.metadata.status === "ready" ? (
            <>
              <span>FROM THE PAGE</span>
              {data.metadata.title && <strong>{data.metadata.title}</strong>}
              {data.metadata.description && <p>{data.metadata.description}</p>}
            </>
          ) : (
            <span>
              {data.metadata.status === "failed"
                ? "Page details unavailable"
                : "Fetching page details…"}
            </span>
          )}
        </div>
      )}
      <div className="tags">
        {data.tags.map((tag) => (
          <span
            className={tag.toLowerCase() === "important" ? "important" : ""}
            key={tag}
          >
            {tag.toLowerCase() === "important" ? "★ " : ""}
            {tag}
          </span>
        ))}
      </div>
      <Handle
        type="source"
        position={Position.Bottom}
        aria-label="Start a connection"
      />
    </motion.article>
  );
}
const nodeTypes = { card: CardNode };
function Workspace({
  cloud,
  accountControls,
}: {
  cloud?: CloudConnection;
  accountControls: ReactNode;
}) {
  const {
    board,
    setBoard,
    error,
    setError,
    setCanSave,
    status,
    metadata,
    conflict,
    syncFailed,
    resolveConflict,
    retrySync,
  } = useBoard(cloud);
  const [query, setQuery] = useState("");
  const [editing, setEditing] = useState<Card | null>(null);
  const [edgeId, setEdgeId] = useState<string | null>(null);
  const [connectionLabel, setConnectionLabel] = useState("");
  const fileInput = useRef<HTMLInputElement>(null);
  const { screenToFlowPosition, fitView } = useReactFlow();
  function copyLocal() {
    try {
      const raw = localStorage.getItem(storageKey);
      if (!raw) {
        setError("There is no local canvas to copy.");
        return;
      }
      const local = parseBoard(raw);
      if (
        !window.confirm(
          "Copy your browser canvas to this cloud workspace? This replaces the current cloud canvas and keeps the local original.",
        )
      )
        return;
      setBoard(local);
    } catch {
      setError(
        "Could not read the local canvas. Import a JSON backup instead.",
      );
    }
  }
  const connect = useCallback(
    (c: Connection) =>
      setBoard((b) => ({
        ...b,
        edges: addEdge({ ...c, type: "default", label: "related" }, b.edges),
      })),
    [setBoard],
  );
  function create(kind: CardData["kind"]) {
    setEditing({
      id: crypto.randomUUID(),
      type: "card",
      position: screenToFlowPosition({
        x: window.innerWidth / 2 - 140,
        y: window.innerHeight / 2 - 100,
      }),
      data: {
        kind,
        title: "",
        url: "",
        emoji: kind === "note" ? "💭" : "🔗",
        note: "",
        tags: [],
      },
    });
    setEdgeId(null);
  }
  function saveCard(e: React.SubmitEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!editing) return;
    const form = new FormData(e.currentTarget);
    const url = String(form.get("url") || "").trim();
    if (editing.data.kind === "bookmark" && !safeUrl(url)) {
      setError("Enter a complete http:// or https:// link.");
      return;
    }
    const card = {
      ...editing,
      data: {
        ...editing.data,
        title: String(form.get("title")).trim(),
        url,
        emoji: String(form.get("emoji") || "🔗"),
        note: String(form.get("note") || ""),
        tags: [
          ...new Set(
            String(form.get("tags") || "")
              .split(",")
              .map((t) => t.trim())
              .filter(Boolean),
          ),
        ],
      },
    };
    if (!card.data.title) return;
    setBoard((b) => ({
      ...b,
      nodes: b.nodes.some((n) => n.id === card.id)
        ? b.nodes.map((n) => (n.id === card.id ? card : n))
        : [...b.nodes, card],
    }));
    setEditing(null);
    setError("");
  }
  function removeCard() {
    if (!editing) return;
    setBoard((b) => ({
      ...b,
      nodes: b.nodes.filter((n) => n.id !== editing.id),
      edges: b.edges.filter(
        (e) => e.source !== editing.id && e.target !== editing.id,
      ),
    }));
    setEditing(null);
  }
  function exportBoard() {
    const url = URL.createObjectURL(
      new Blob([JSON.stringify(board, null, 2)], { type: "application/json" }),
    );
    const a = document.createElement("a");
    a.href = url;
    a.download = "untangle-backup.json";
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  async function importBoard(file?: File) {
    if (!file) return;
    try {
      if (file.size > 10_000_000)
        throw new Error("Backup must be smaller than 10 MB.");
      const next = parseBoard(await file.text());
      if (
        board.nodes.length &&
        !window.confirm(
          "Replace this canvas with the imported backup? Export first to keep the current canvas.",
        )
      )
        return;
      setBoard(next);
      setCanSave(true);
      setError("");
      setTimeout(() => fitView({ padding: 0.3, maxZoom: 1 }), 50);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not import backup.");
    } finally {
      if (fileInput.current) fileInput.current.value = "";
    }
  }
  const visibleNodes: Card[] = board.nodes.map((n) => ({
    ...n,
    data: {
      ...n.data,
      metadata: metadata[n.id]?.url === n.data.url ? metadata[n.id] : undefined,
    },
    style: {
      opacity:
        !query ||
        `${n.data.title} ${n.data.note} ${n.data.tags.join(" ")} ${n.data.url}`
          .toLowerCase()
          .includes(query.toLowerCase())
          ? 1
          : 0.16,
    },
  }));
  return (
    <div className="app-shell">
      <header>
        <a className="brand" href="/" aria-label="Untangle home">
          <span className="brand-icon">↝</span>untangle
          <span className="brand-dot">.</span>
        </a>
        <span className="header-divider" />
        <span className="workspace-name">
          My rabbit hole <span>PERSONAL SPACE</span>
        </span>
        <div className="header-actions">
          {accountControls}
          {cloud && (
            <Backups
              workspaceId={cloud.snapshot.workspaceId}
              onRestore={setBoard}
            />
          )}
          {cloud && (
            <button className="account-button" onClick={copyLocal}>
              Copy local canvas
            </button>
          )}
          <span className="save-status">
            <i />
            {status}
          </span>
          <button
            className="icon-button"
            onClick={exportBoard}
            title="Export backup"
            aria-label="Export backup"
          >
            <Download size={18} />
          </button>
          <button
            className="icon-button"
            onClick={() => fileInput.current?.click()}
            title="Import backup"
            aria-label="Import backup"
          >
            <Upload size={18} />
          </button>
        </div>
      </header>
      <div className="canvas-toolbar">
        <div>
          <span className="eyebrow">A LITTLE CHAOS. A LOT OF POSSIBILITY.</span>
          <h1>
            Your curiosity, connected<span>.</span>
          </h1>
        </div>
        <label className="search">
          <Search size={17} />
          <input
            aria-label="Search cards"
            placeholder="Find a thought, tag, or link…"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
          {query && (
            <button aria-label="Clear search" onClick={() => setQuery("")}>
              <X size={14} />
            </button>
          )}
        </label>
      </div>
      <main aria-label="Research canvas">
        <ReactFlow
          nodes={visibleNodes}
          edges={board.edges}
          nodeTypes={nodeTypes}
          onNodesChange={(changes) =>
            setBoard((b) => ({
              ...b,
              nodes: applyNodeChanges(changes, b.nodes),
            }))
          }
          onEdgesChange={(changes) =>
            setBoard((b) => ({
              ...b,
              edges: applyEdgeChanges(changes, b.edges),
            }))
          }
          onConnect={connect}
          isValidConnection={(c) => c.source !== c.target}
          onNodeDoubleClick={(_, n) => {
            setEditing(n);
            setEdgeId(null);
          }}
          onEdgeClick={(_, e) => {
            setEdgeId(e.id);
            setConnectionLabel(String(e.label || ""));
            setEditing(null);
          }}
          fitView
          fitViewOptions={{ padding: 0.3, maxZoom: 1 }}
          minZoom={0.2}
          maxZoom={2}
          deleteKeyCode={["Backspace", "Delete"]}
        >
          <Background color="#d4d4d2" gap={22} size={1.2} />
          <Controls showInteractive={false} />
        </ReactFlow>
        {!board.nodes.length && (
          <div className="empty-state">
            <div className="empty-art">
              ✳<span>↗</span>
            </div>
            <span className="eyebrow">EVERY RABBIT HOLE STARTS SOMEWHERE</span>
            <h2>
              Drop a link.
              <br />
              See where it takes you.
            </h2>
            <p>
              A space for good finds, unfinished thoughts,
              <br />
              and the connections in between.
            </p>
            <button className="primary" onClick={() => create("bookmark")}>
              <Plus size={18} />
              Save your first link
            </button>
            <button
              className="text-button"
              onClick={() => {
                setBoard(exampleBoard);
                setTimeout(() => fitView({ padding: 0.3, maxZoom: 1 }), 50);
              }}
            >
              Or explore an example canvas ↗
            </button>
          </div>
        )}
      </main>
      <div className="bottom-hint">
        <MousePointer2 size={14} />
        <span>
          Drag to explore · Double-click a card to edit · Join the dots to
          connect
        </span>
      </div>
      <nav className="dock" aria-label="Add to canvas">
        <button onClick={() => create("bookmark")}>
          <Plus size={19} />
          <span>Save link</span>
        </button>
        <span className="dock-divider" />
        <button onClick={() => create("note")}>
          <StickyNote size={18} />
          <span>Side note</span>
        </button>
        <span className="dock-spark">
          <Sparkles size={17} />
        </span>
      </nav>
      <div className="count">
        {board.nodes.length} ideas <span> / </span>
        {board.edges.length} connections
      </div>
      {cloud && (conflict || syncFailed) && (
        <div className="sync-actions" role="status">
          {conflict ? (
            <>
              <span>Another device changed this canvas.</span>
              <button onClick={() => void resolveConflict(false)}>
                Load cloud version
              </button>
              <button onClick={() => void resolveConflict(true)}>
                Replace cloud with my edits
              </button>
            </>
          ) : (
            <button onClick={retrySync}>Retry cloud save</button>
          )}
        </div>
      )}
      {error && (
        <div className="error" role="alert">
          {error}
          <button aria-label="Dismiss error" onClick={() => setError("")}>
            <X size={16} />
          </button>
        </div>
      )}
      {editing && (
        <aside className="editor" aria-label="Card editor">
          <div className="editor-heading">
            <h2>
              {board.nodes.some((n) => n.id === editing.id)
                ? "Edit your idea"
                : "A new rabbit hole"}
            </h2>
            <button aria-label="Close editor" onClick={() => setEditing(null)}>
              <X />
            </button>
          </div>
          <form key={editing.id} onSubmit={saveCard}>
            <label>
              Emoji
              <input
                name="emoji"
                defaultValue={editing.data.emoji}
                maxLength={20}
              />
            </label>
            <label>
              Title
              <input
                name="title"
                defaultValue={editing.data.title}
                placeholder="Give this idea a name"
                required
                maxLength={180}
              />
            </label>
            {editing.data.kind === "bookmark" && (
              <label>
                Link
                <input
                  name="url"
                  type="url"
                  defaultValue={editing.data.url}
                  placeholder="https://…"
                  required
                />
              </label>
            )}
            <label>
              Tags <small>separate with commas</small>
              <input
                name="tags"
                defaultValue={editing.data.tags.join(", ")}
                placeholder="Important, Design, Read later"
              />
            </label>
            <label>
              Your note
              <textarea
                name="note"
                defaultValue={editing.data.note}
                placeholder="Why did this catch your eye?"
                rows={6}
              />
            </label>
            <button className="primary" type="submit">
              Save idea <ArrowUpRight size={18} />
            </button>
            {board.nodes.some((n) => n.id === editing.id) && (
              <button
                className="delete-button"
                type="button"
                onClick={removeCard}
              >
                <Trash2 size={16} />
                Delete card
              </button>
            )}
          </form>
        </aside>
      )}
      {edgeId && (
        <aside className="edge-editor" aria-label="Connection editor">
          <button
            className="close-edge"
            aria-label="Close connection editor"
            onClick={() => setEdgeId(null)}
          >
            <X size={16} />
          </button>
          <label>
            How are these connected?
            <input
              aria-label="Connection label"
              value={connectionLabel}
              maxLength={80}
              onChange={(e) => setConnectionLabel(e.target.value)}
            />
          </label>
          <button
            className="primary"
            onClick={() => {
              setBoard((b) => ({
                ...b,
                edges: b.edges.map((e) =>
                  e.id === edgeId ? { ...e, label: connectionLabel } : e,
                ),
              }));
              setEdgeId(null);
            }}
          >
            Save connection
          </button>
          <button
            className="delete-button"
            onClick={() => {
              setBoard((b) => ({
                ...b,
                edges: b.edges.filter((e) => e.id !== edgeId),
              }));
              setEdgeId(null);
            }}
          >
            Remove connection
          </button>
        </aside>
      )}
      <input
        hidden
        type="file"
        accept="application/json,.json"
        ref={fileInput}
        onChange={(e) => void importBoard(e.target.files?.[0])}
      />
    </div>
  );
}
export default function App() {
  return (
    <MotionConfig reducedMotion="user">
      <ReactFlowProvider>
        <Account>
          {(cloud, controls) => (
            <Workspace
              key={cloud?.userId || "local"}
              cloud={cloud}
              accountControls={controls}
            />
          )}
        </Account>
      </ReactFlowProvider>
    </MotionConfig>
  );
}
