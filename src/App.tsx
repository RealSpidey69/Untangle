import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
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
import { ResearchTools, Library } from "./research/ResearchTools";
import { filterCards, matchesQuery } from "./research/graph";
import { defaultFilters, type SavedView } from "./research/types";
import { CaptureTools, PreviewUpload } from "./capture/CaptureTools";
import { usePreviews } from "./capture/previews";
import { Collaboration } from "./collaboration/Collaboration";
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
      {typeof data.previewUrl === "string" && (
        <img
          className="card-preview"
          src={data.previewUrl}
          alt="Attached preview"
          loading="lazy"
        />
      )}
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
    readOnly,
    role,
    revoked,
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
    transient,
    undo,
    redo,
    canUndo,
    canRedo,
    begin,
    end,
  } = useBoard(cloud);
  const previews = usePreviews(cloud);
  const [query, setQuery] = useState("");
  const [filters, setFilters] = useState(defaultFilters);
  const [mode, setMode] = useState<"canvas" | "library">("canvas");
  const editorOrigin = useRef<HTMLElement | null>(null);
  function openEditor(card: Card) {
    if (readOnly) return;
    editorOrigin.current = document.activeElement as HTMLElement;
    setEditing(card);
    setEdgeId(null);
  }
  function closeEditor() {
    setEditing(null);
    editorOrigin.current?.focus();
  }

  const [editing, setEditing] = useState<Card | null>(null);
  const [edgeId, setEdgeId] = useState<string | null>(null);
  const [connectionLabel, setConnectionLabel] = useState("");
  const fileInput = useRef<HTMLInputElement>(null);
  const { screenToFlowPosition, fitView, getViewport, setViewport } =
    useReactFlow();
  useEffect(() => {
    if (editing)
      document
        .querySelector<HTMLInputElement>('.editor input[name="title"]')
        ?.focus();
  }, [editing]);
  useEffect(() => {
    function keys(event: KeyboardEvent) {
      const target = event.target as HTMLElement;
      if (event.key === "Escape") {
        setEditing(null);
        setEdgeId(null);
        return;
      }
      if (target.closest('input,textarea,select,[contenteditable="true"]'))
        return;
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "z") {
        event.preventDefault();
        if (event.shiftKey) redo();
        else undo();
      }
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "y") {
        event.preventDefault();
        redo();
      }
    }
    document.addEventListener("keydown", keys);
    return () => document.removeEventListener("keydown", keys);
  }, [undo, redo]);
  function loadView(view: SavedView) {
    setFilters({
      trailId: view.trailId,
      tag: view.tag,
      status: view.status,
      focusId: view.focusId,
      depth: view.depth,
    });
    setQuery("");
    setMode("canvas");
    const positions = new Map(
      view.positions.map((p) => [p.id, { x: p.x, y: p.y }]),
    );
    setBoard((b) => ({
      ...b,
      viewport: view.viewport,
      nodes: b.nodes.map((n) => ({
        ...n,
        position: positions.get(n.id) || n.position,
      })),
    }));
    void setViewport(view.viewport);
  }
  function focusCard(id: string) {
    setFilters({ ...defaultFilters, status: "all", focusId: id });
    setQuery("");
    setMode("canvas");
    setTimeout(() => fitView({ padding: 0.3, maxZoom: 1 }), 50);
  }
  function toggleCard(id: string, field: "readLater" | "archived") {
    setBoard((b) => ({
      ...b,
      nodes: b.nodes.map((n) =>
        n.id === id
          ? { ...n, data: { ...n.data, [field]: !n.data[field] } }
          : n,
      ),
    }));
  }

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
    openEditor({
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
        kind: editing.data.kind,
        title: String(form.get("title")).trim(),
        url,
        emoji: String(form.get("emoji") || "🔗"),
        note: String(form.get("note") || ""),
        readLater: form.get("readLater") === "on",
        archived: form.get("archived") === "on",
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
      trails: (b.trails || []).map((t) => ({
        ...t,
        itemIds: form.getAll("trail").includes(t.id)
          ? [...new Set([...t.itemIds, card.id])]
          : t.itemIds.filter((id) => id !== card.id),
      })),
      nodes: b.nodes.some((n) => n.id === card.id)
        ? b.nodes.map((n) => (n.id === card.id ? card : n))
        : [...b.nodes, card],
    }));
    closeEditor();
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
    if (
      previews.assets.some(
        (asset) =>
          asset.state === "ready" &&
          board.nodes.some((n) => n.id === asset.item_id),
      ) &&
      !window.confirm(
        "JSON contains graph data only. Use portable ZIP to include image files. Export graph JSON only?",
      )
    )
      return;
    const url = URL.createObjectURL(
      new Blob([JSON.stringify(parseBoard(JSON.stringify(board)), null, 2)], {
        type: "application/json",
      }),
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
  const filtered = useMemo(() => filterCards(board, filters), [board, filters]);
  const matching = useMemo(
    () => filtered.filter((n) => matchesQuery(n, query)),
    [filtered, query],
  );
  const visibleNodes: Card[] = useMemo(
    () =>
      [...filtered]
        .sort(
          (a, b) =>
            Number(b.id === filters.focusId) -
              Number(a.id === filters.focusId) ||
            Number(matchesQuery(b, query)) - Number(matchesQuery(a, query)),
        )
        .slice(0, 250)
        .map((n) => ({
          ...n,
          data: {
            ...n.data,
            previewUrl: previews.assets.find((asset) => asset.item_id === n.id)
              ?.url,
            metadata:
              metadata[n.id]?.url === n.data.url ? metadata[n.id] : undefined,
          },
          style: { opacity: matchesQuery(n, query) ? 1 : 0.16 },
        })),
    [filtered, metadata, query, filters.focusId, previews.assets],
  );
  const visibleIds = new Set(visibleNodes.map((n) => n.id));
  const visibleEdges = board.edges.filter(
    (e) => visibleIds.has(e.source) && visibleIds.has(e.target),
  );
  if (revoked)
    return (
      <div className="cloud-loading">
        <p>Workspace access was removed. Open another workspace.</p>
        {accountControls}
      </div>
    );
  return (
    <div className="app-shell">
      <header>
        <a className="brand" href="/" aria-label="Untangle home">
          <span className="brand-icon">↝</span>untangle
          <span className="brand-dot">.</span>
        </a>
        <span className="header-divider" />
        <span className="workspace-name">
          {cloud?.snapshot.name || "My rabbit hole"}{" "}
          <span>{cloud ? role.toUpperCase() : "PERSONAL SPACE"}</span>
        </span>
        <div className="header-actions">
          {accountControls}
          {cloud && (
            <Collaboration
              onFocus={focusCard}
              cloud={cloud}
              board={board}
              setBoard={setBoard}
              role={role}
            />
          )}
          {!readOnly && (
            <CaptureTools
              canManagePreviews={role === "owner"}
              board={board}
              setBoard={setBoard}
              cloud={cloud}
              previews={previews}
            />
          )}
          {cloud && !readOnly && (
            <Backups
              workspaceId={cloud.snapshot.workspaceId}
              onRestore={setBoard}
            />
          )}
          {cloud && !readOnly && (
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
            disabled={readOnly}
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
      <ResearchTools
        readOnly={readOnly}
        board={board}
        setBoard={setBoard}
        filters={filters}
        setFilters={setFilters}
        mode={mode}
        setMode={setMode}
        undo={undo}
        redo={redo}
        canUndo={canUndo}
        canRedo={canRedo}
        getViewport={getViewport}
        loadView={loadView}
        onError={setError}
      />
      <main aria-label="Research canvas">
        {mode === "library" && (
          <Library
            readOnly={readOnly}
            cards={matching}
            board={board}
            onEdit={openEditor}
            onFocus={focusCard}
            onToggle={toggleCard}
            queryKey={JSON.stringify([filters, query])}
          />
        )}
        <div
          className="flow-surface"
          style={{
            visibility: mode === "canvas" ? "visible" : "hidden",
            opacity: mode === "canvas" ? 1 : 0,
            pointerEvents: mode === "canvas" ? "auto" : "none",
          }}
          aria-hidden={mode !== "canvas"}
          inert={mode !== "canvas"}
        >
          <ReactFlow
            nodesDraggable={!readOnly}
            nodesConnectable={!readOnly}
            nodes={visibleNodes}
            edges={visibleEdges}
            nodeTypes={nodeTypes}
            onNodesChange={(changes) =>
              (changes.every(
                (c) =>
                  c.type === "dimensions" ||
                  c.type === "select" ||
                  (c.type === "position" && c.dragging),
              )
                ? transient
                : setBoard)((b) => ({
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
            onNodeDragStart={begin}
            onNodeDragStop={end}
            onMoveEnd={(_, viewport) => transient((b) => ({ ...b, viewport }))}
            defaultViewport={board.viewport}
            onlyRenderVisibleElements
            onConnect={connect}
            isValidConnection={(c) => c.source !== c.target}
            onNodeDoubleClick={(_, n) => {
              openEditor(n);
            }}
            onEdgeClick={(_, e) => {
              setEdgeId(e.id);
              setConnectionLabel(String(e.label || ""));
              setEditing(null);
            }}
            fitView={!board.viewport}
            fitViewOptions={{ padding: 0.3, maxZoom: 1 }}
            minZoom={0.2}
            maxZoom={2}
            deleteKeyCode={readOnly ? null : ["Backspace", "Delete"]}
          >
            <Background color="#d4d4d2" gap={22} size={1.2} />
            <Controls showInteractive={false} />
          </ReactFlow>
        </div>
        {mode === "canvas" && filtered.length > 250 && (
          <div className="graph-limit" role="status">
            Showing 250 of {filtered.length} cards. Narrow the trail or use
            Library to find any card.
          </div>
        )}
        {mode === "canvas" &&
          board.nodes.length > 0 &&
          filtered.length === 0 && (
            <div className="filtered-empty">
              No cards match these filters.{" "}
              <button onClick={() => setFilters(defaultFilters)}>
                Reset filters
              </button>
            </div>
          )}
        {mode === "canvas" && !board.nodes.length && (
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
            <button
              disabled={readOnly}
              className="primary"
              onClick={() => create("bookmark")}
            >
              <Plus size={18} />
              Save your first link
            </button>
            <button
              disabled={readOnly}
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
        <button disabled={readOnly} onClick={() => create("bookmark")}>
          <Plus size={19} />
          <span>Save link</span>
        </button>
        <span className="dock-divider" />
        <button disabled={readOnly} onClick={() => create("note")}>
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
              <button
                disabled={readOnly}
                onClick={() => void resolveConflict(true)}
              >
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
      {editing && !readOnly && (
        <aside className="editor" aria-label="Card editor">
          <div className="editor-heading">
            <h2>
              {board.nodes.some((n) => n.id === editing.id)
                ? "Edit your idea"
                : "A new rabbit hole"}
            </h2>
            <button aria-label="Close editor" onClick={closeEditor}>
              <X />
            </button>
          </div>
          {board.nodes.some((n) => n.id === editing.id) && (
            <PreviewUpload
              canManagePreviews={role === "owner"}
              itemId={editing.id}
              cloud={cloud}
              previews={previews}
              onError={setError}
            />
          )}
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
            <fieldset className="card-options">
              <legend>Reading status</legend>
              <label>
                <input
                  type="checkbox"
                  name="readLater"
                  defaultChecked={!!editing.data.readLater}
                />
                Read later
              </label>
              <label>
                <input
                  type="checkbox"
                  name="archived"
                  defaultChecked={!!editing.data.archived}
                />
                Archived
              </label>
            </fieldset>
            {!!board.trails?.length && (
              <fieldset className="card-options">
                <legend>Trails</legend>
                {board.trails.map((t) => (
                  <label key={t.id}>
                    <input
                      type="checkbox"
                      name="trail"
                      value={t.id}
                      defaultChecked={
                        t.itemIds.includes(editing.id) ||
                        (!board.nodes.some((n) => n.id === editing.id) &&
                          t.id === filters.trailId)
                      }
                    />
                    {t.name}
                  </label>
                ))}
              </fieldset>
            )}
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
      {edgeId && !readOnly && (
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
              key={
                cloud
                  ? `${cloud.userId}:${cloud.snapshot.workspaceId}:${cloud.selection || 0}`
                  : "local"
              }
              cloud={cloud}
              accountControls={controls}
            />
          )}
        </Account>
      </ReactFlowProvider>
    </MotionConfig>
  );
}
