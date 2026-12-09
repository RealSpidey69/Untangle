import { useState, type Dispatch, type SetStateAction } from "react";
import { safeUrl, type Board, type Card } from "../model";
import {
  defaultFilters,
  type Filters,
  type SavedView,
  type Viewport,
} from "./types";
export function ResearchTools({
  readOnly = false,
  board,
  setBoard,
  filters,
  setFilters,
  mode,
  setMode,
  undo,
  redo,
  canUndo,
  canRedo,
  getViewport,
  loadView,
  onError,
}: {
  readOnly?: boolean;
  board: Board;
  setBoard: Dispatch<SetStateAction<Board>>;
  filters: Filters;
  setFilters: Dispatch<SetStateAction<Filters>>;
  mode: "canvas" | "library";
  setMode: (mode: "canvas" | "library") => void;
  undo: () => void;
  redo: () => void;
  canUndo: boolean;
  canRedo: boolean;
  getViewport: () => Viewport;
  loadView: (view: SavedView) => void;
  onError: (message: string) => void;
}) {
  const [panel, setPanel] = useState<"organize" | "connections" | null>(null);
  const tags = [...new Set(board.nodes.flatMap((n) => n.data.tags))].sort();
  const trails = board.trails || [];
  const selectedTrail = trails.find((t) => t.id === filters.trailId);
  const [relationPage, setRelationPage] = useState(0);
  const relations = filters.focusId
    ? board.edges.filter(
        (e) => e.source === filters.focusId || e.target === filters.focusId,
      )
    : board.edges;
  const page = Math.min(
    relationPage,
    Math.max(0, Math.ceil(relations.length / 25) - 1),
  );
  const titles = new Map(board.nodes.map((n) => [n.id, n.data.title]));
  return (
    <>
      <nav className="research-toolbar" aria-label="Research tools">
        <div className="view-switch">
          <button
            aria-pressed={mode === "canvas"}
            onClick={() => setMode("canvas")}
          >
            Canvas
          </button>
          <button
            aria-pressed={mode === "library"}
            onClick={() => setMode("library")}
          >
            Library
          </button>
        </div>
        <label>
          <span className="sr-only">Filter by trail</span>
          <select
            aria-label="Filter by trail"
            value={filters.trailId}
            onChange={(e) =>
              setFilters((f) => ({ ...f, trailId: e.target.value }))
            }
          >
            <option value="">All trails</option>
            {trails.map((t) => (
              <option value={t.id} key={t.id}>
                {t.name}
              </option>
            ))}
          </select>
        </label>
        <label>
          <span className="sr-only">Filter by tag</span>
          <select
            aria-label="Filter by tag"
            value={filters.tag}
            onChange={(e) => setFilters((f) => ({ ...f, tag: e.target.value }))}
          >
            <option value="">All tags</option>
            {tags.map((t) => (
              <option key={t}>{t}</option>
            ))}
          </select>
        </label>
        <select
          aria-label="Filter by status"
          value={filters.status}
          onChange={(e) =>
            setFilters((f) => ({
              ...f,
              status: e.target.value as Filters["status"],
            }))
          }
        >
          <option value="active">Active</option>
          <option value="readLater">Read later</option>
          <option value="archived">Archived</option>
          <option value="all">All items</option>
        </select>
        <button
          onClick={() => setPanel(panel === "organize" ? null : "organize")}
          aria-expanded={panel === "organize"}
        >
          Trails & views
        </button>
        <button
          onClick={() =>
            setPanel(panel === "connections" ? null : "connections")
          }
          aria-expanded={panel === "connections"}
        >
          Connections
        </button>
        <button onClick={undo} disabled={!canUndo} title="Undo (Ctrl/⌘ Z)">
          Undo
        </button>
        <button
          onClick={redo}
          disabled={!canRedo}
          title="Redo (Ctrl/⌘ Shift Z)"
        >
          Redo
        </button>
        {filters.focusId && (
          <>
            <span className="focus-label">
              Around: {titles.get(filters.focusId)}
            </span>
            <button
              disabled={filters.depth >= 3}
              onClick={() =>
                setFilters((f) => ({ ...f, depth: Math.min(3, f.depth + 1) }))
              }
            >
              Expand related
            </button>
          </>
        )}
        {(filters.focusId ||
          filters.trailId ||
          filters.tag ||
          filters.status !== "active") && (
          <button onClick={() => setFilters(defaultFilters)}>
            Reset filters
          </button>
        )}
      </nav>
      {panel === "organize" && (
        <aside className="research-panel" aria-label="Trails and saved views">
          <button
            className="panel-close"
            aria-label="Close trails and views"
            onClick={() => setPanel(null)}
          >
            ×
          </button>
          <h2>Follow a trail</h2>
          <p>Group discoveries without moving them out of your library.</p>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              const form = e.currentTarget;
              const name = String(new FormData(form).get("name") || "").trim();
              if (!name) return;
              if (trails.length >= 100) {
                onError("You can save up to 100 trails.");
                return;
              }
              const id = crypto.randomUUID();
              setBoard((b) => ({
                ...b,
                trails: [...(b.trails || []), { id, name, itemIds: [] }],
              }));
              setFilters((f) => ({ ...f, trailId: id, focusId: "" }));
              form.reset();
            }}
          >
            <label>
              New trail name
              <input name="name" maxLength={100} required />
            </label>
            <button disabled={readOnly} className="primary">
              Create trail
            </button>
          </form>
          {selectedTrail && (
            <form
              key={selectedTrail.id}
              onSubmit={(e) => {
                e.preventDefault();
                const name = String(
                  new FormData(e.currentTarget).get("name") || "",
                ).trim();
                if (name)
                  setBoard((b) => ({
                    ...b,
                    trails: b.trails?.map((t) =>
                      t.id === selectedTrail.id ? { ...t, name } : t,
                    ),
                  }));
              }}
            >
              <label>
                Rename selected trail
                <input
                  name="name"
                  defaultValue={selectedTrail.name}
                  maxLength={100}
                  required
                />
              </label>
              <button disabled={readOnly}>Rename trail</button>
              <button
                type="button"
                disabled={readOnly}
                className="delete-button"
                onClick={() => {
                  setBoard((b) => ({
                    ...b,
                    trails: b.trails?.filter((t) => t.id !== selectedTrail.id),
                  }));
                  setFilters((f) => ({ ...f, trailId: "" }));
                }}
              >
                Delete trail (keep cards)
              </button>
            </form>
          )}
          <h2>Save this view</h2>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              const form = e.currentTarget;
              const name = String(new FormData(form).get("name") || "").trim();
              if (!name) return;
              if ((board.views?.length || 0) >= 30) {
                onError("You can save up to 30 views.");
                return;
              }
              setBoard((b) => ({
                ...b,
                views: [
                  ...(b.views || []),
                  {
                    ...filters,
                    id: crypto.randomUUID(),
                    name,
                    viewport: getViewport(),
                    positions: b.nodes.map((n) => ({
                      id: n.id,
                      ...n.position,
                    })),
                  },
                ],
              }));
              form.reset();
            }}
          >
            <label>
              View name
              <input name="name" maxLength={100} required />
            </label>
            <button disabled={readOnly} className="primary">
              Save current view
            </button>
          </form>
          <ul className="saved-views">
            {board.views?.map((view) => (
              <li key={view.id}>
                <button
                  onClick={() => {
                    loadView(view);
                    setPanel(null);
                  }}
                >
                  {view.name}
                </button>
                <button
                  disabled={readOnly}
                  aria-label={`Delete view ${view.name}`}
                  onClick={() =>
                    setBoard((b) => ({
                      ...b,
                      views: b.views?.filter((v) => v.id !== view.id),
                    }))
                  }
                >
                  ×
                </button>
              </li>
            ))}
          </ul>
        </aside>
      )}
      {panel === "connections" && (
        <aside className="research-panel" aria-label="Manage connections">
          <button
            className="panel-close"
            aria-label="Close connections"
            onClick={() => setPanel(null)}
          >
            ×
          </button>
          <h2>Connect two ideas</h2>
          <p>
            Choose the cards and describe the relationship. No dragging
            required.
          </p>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              const f = new FormData(e.currentTarget);
              const source = String(f.get("source"));
              const target = String(f.get("target"));
              const label = String(f.get("label")).trim();
              if (source === target) {
                onError("Choose two different cards.");
                return;
              }
              if (
                board.edges.some(
                  (edge) => edge.source === source && edge.target === target,
                )
              ) {
                onError(
                  "These cards are already connected. Edit the connection below.",
                );
                return;
              }
              setBoard((b) => ({
                ...b,
                edges: [
                  ...b.edges,
                  {
                    id: crypto.randomUUID(),
                    source,
                    target,
                    label,
                    type: "default",
                  },
                ],
              }));
              onError("");
            }}
          >
            <label>
              From card
              <select name="source" required defaultValue="">
                <option value="" disabled>
                  Choose a card
                </option>
                {board.nodes.map((n) => (
                  <option key={n.id} value={n.id}>
                    {n.data.title}
                  </option>
                ))}
              </select>
            </label>
            <label>
              To card
              <select name="target" required defaultValue="">
                <option value="" disabled>
                  Choose a card
                </option>
                {board.nodes.map((n) => (
                  <option key={n.id} value={n.id}>
                    {n.data.title}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Relationship
              <input name="label" defaultValue="related" maxLength={80} />
            </label>
            <button
              className="primary"
              disabled={readOnly || board.nodes.length < 2}
            >
              Create connection
            </button>
          </form>
          <h2>Relationships ({relations.length})</h2>
          {relations.slice(page * 25, page * 25 + 25).map((edge) => (
            <form
              className="relationship"
              key={`${edge.id}-${edge.label}`}
              onSubmit={(e) => {
                e.preventDefault();
                const label = String(
                  new FormData(e.currentTarget).get("label"),
                );
                setBoard((b) => ({
                  ...b,
                  edges: b.edges.map((item) =>
                    item.id === edge.id ? { ...item, label } : item,
                  ),
                }));
              }}
            >
              <p>
                {titles.get(edge.source)} → {titles.get(edge.target)}
              </p>
              <label>
                Edit relationship
                <input
                  name="label"
                  defaultValue={String(edge.label || "")}
                  maxLength={80}
                />
              </label>
              <button disabled={readOnly}>Update relationship</button>
              <button
                type="button"
                disabled={readOnly}
                className="delete-button"
                onClick={() =>
                  setBoard((b) => ({
                    ...b,
                    edges: b.edges.filter((item) => item.id !== edge.id),
                  }))
                }
              >
                Delete relationship
              </button>
            </form>
          ))}
          <div className="pagination">
            <button
              disabled={page === 0}
              onClick={() => setRelationPage(page - 1)}
            >
              Previous relationships
            </button>
            <button
              disabled={(page + 1) * 25 >= relations.length}
              onClick={() => setRelationPage(page + 1)}
            >
              Next relationships
            </button>
          </div>
        </aside>
      )}
    </>
  );
}
export function Library({
  readOnly = false,
  cards,
  board,
  onEdit,
  onFocus,
  onToggle,
  queryKey,
}: {
  cards: Card[];
  readOnly?: boolean;
  board: Board;
  onEdit: (card: Card) => void;
  onFocus: (id: string) => void;
  onToggle: (id: string, field: "readLater" | "archived") => void;
  queryKey: string;
}) {
  const [paging, setPaging] = useState({ key: queryKey, page: 0 });
  const page = Math.min(
    paging.key === queryKey ? paging.page : 0,
    Math.max(0, Math.ceil(cards.length / 50) - 1),
  );
  return (
    <section className="library" aria-label="Bookmark library">
      <div className="library-heading">
        <h2>Your research library</h2>
        <span role="status">{cards.length} matching ideas</span>
      </div>
      {!cards.length && (
        <p>No cards match. Change your filters or save a new idea.</p>
      )}
      <ul>
        {cards.slice(page * 50, page * 50 + 50).map((n) => (
          <li key={n.id}>
            <div className="library-emoji" aria-hidden="true">
              {n.data.emoji}
            </div>
            <div className="library-content">
              <h3>{n.data.title}</h3>
              {n.data.url && (
                <a
                  href={safeUrl(n.data.url) || undefined}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  {new URL(n.data.url).hostname} ↗
                </a>
              )}
              <p>{n.data.note}</p>
              <div className="tags">
                {n.data.tags.map((tag) => (
                  <span key={tag}>{tag}</span>
                ))}
                {board.trails
                  ?.filter((t) => t.itemIds.includes(n.id))
                  .map((t) => (
                    <span className="important" key={t.id}>
                      ↝ {t.name}
                    </span>
                  ))}
              </div>
            </div>
            <div className="library-actions">
              <button
                disabled={readOnly}
                onClick={() => onEdit(n)}
                aria-label={`Edit ${n.data.title}`}
              >
                Edit
              </button>
              <button
                disabled={readOnly}
                aria-pressed={!!n.data.readLater}
                onClick={() => onToggle(n.id, "readLater")}
              >
                {n.data.readLater ? "Mark as read" : "Read later"}
              </button>
              <button
                disabled={readOnly}
                onClick={() => onToggle(n.id, "archived")}
              >
                {n.data.archived ? "Unarchive" : "Archive"}
              </button>
              <button onClick={() => onFocus(n.id)}>Explore connections</button>
            </div>
          </li>
        ))}
      </ul>
      <div className="pagination">
        <button
          disabled={page === 0}
          onClick={() => setPaging({ key: queryKey, page: page - 1 })}
        >
          Previous page
        </button>
        <span>
          Page {page + 1} of {Math.max(1, Math.ceil(cards.length / 50))}
        </span>
        <button
          disabled={(page + 1) * 50 >= cards.length}
          onClick={() => setPaging({ key: queryKey, page: page + 1 })}
        >
          Next page
        </button>
      </div>
    </section>
  );
}
