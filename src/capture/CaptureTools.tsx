import { useRef, useState, type Dispatch, type SetStateAction } from "react";
import { safeUrl, type Board } from "../model";
import { readBoard, type CloudConnection } from "../cloud/client";
import {
  decodeCapture,
  mergeBookmarks,
  normalizeUrl,
  parseBookmarkHtml,
  type Capture,
} from "./bookmarks";
import { readPortable, writePortable, type PortableImage } from "./portable";
import { usePreviews, validateImage } from "./previews";
type Previews = ReturnType<typeof usePreviews>;
function initialCapture() {
  try {
    if (location.hash.startsWith("#capture=")) {
      const value = decodeCapture(location.hash);
      sessionStorage.setItem("untangle.capture", JSON.stringify(value));
      history.replaceState(null, "", location.pathname + location.search);
      return value;
    }
    const raw = sessionStorage.getItem("untangle.capture");
    if (!raw) return null;
    const bytes = new TextEncoder().encode(raw);
    return decodeCapture("#capture=" + btoa(String.fromCharCode(...bytes)));
  } catch {
    sessionStorage.setItem(
      "untangle.capture.error",
      "The captured link could not be read. Send it again from the extension.",
    );
    return null;
  }
}
function download(bytes: Uint8Array, name: string, mime: string) {
  const url = URL.createObjectURL(
    new Blob([new Uint8Array(bytes)], { type: mime }),
  );
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
function remap(board: Board, images: PortableImage[]) {
  const ids = new Map(board.nodes.map((n) => [n.id, crypto.randomUUID()]));
  return {
    board: {
      ...board,
      nodes: board.nodes.map((n) => ({ ...n, id: ids.get(n.id)! })),
      edges: board.edges.map((e) => ({
        ...e,
        id: crypto.randomUUID(),
        source: ids.get(e.source)!,
        target: ids.get(e.target)!,
      })),
      trails: board.trails?.map((t) => ({
        ...t,
        itemIds: t.itemIds.map((id) => ids.get(id)!),
      })),
      views: board.views?.map((v) => ({
        ...v,
        focusId: ids.get(v.focusId) || "",
        positions: v.positions.map((p) => ({ ...p, id: ids.get(p.id)! })),
      })),
    },
    images: images.map((image) => ({
      ...image,
      itemId: ids.get(image.itemId)!,
    })),
  };
}
export function CaptureTools({
  canManagePreviews = true,
  board,
  setBoard,
  cloud,
  previews,
}: {
  board: Board;
  setBoard: Dispatch<SetStateAction<Board>>;
  canManagePreviews?: boolean;
  cloud?: CloudConnection;
  previews: Previews;
}) {
  const [capture, setCapture] = useState<Capture | null>(initialCapture);
  const [open, setOpen] = useState(
    !!capture || !!sessionStorage.getItem("untangle.capture.error"),
  );
  const [parsed, setParsed] = useState<ReturnType<
    typeof parseBookmarkHtml
  > | null>(null);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [page, setPage] = useState(0);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState(() => {
    const message = sessionStorage.getItem("untangle.capture.error") || "";
    return message;
  });
  const [pendingImages, setPendingImages] = useState<PortableImage[]>([]);
  const htmlInput = useRef<HTMLInputElement>(null);
  const zipInput = useRef<HTMLInputElement>(null);
  async function htmlFile(file?: File) {
    if (!file) return;
    try {
      if (file.size > 10_000_000)
        throw new Error("Bookmark HTML must be smaller than 10 MB.");
      const result = parseBookmarkHtml(await file.text(), board);
      setParsed(result);
      setSelected(
        new Set(result.links.filter((l) => !l.duplicate).map((l) => l.id)),
      );
      setPage(0);
      setMessage("Review the selection before merging into your canvas.");
    } catch (e) {
      setMessage((e as Error).message);
    } finally {
      if (htmlInput.current) htmlInput.current.value = "";
    }
  }
  async function exportZip() {
    setBusy(true);
    setMessage("Preparing your portable backup…");
    try {
      const images = cloud
        ? await previews.downloadImages(new Set(board.nodes.map((n) => n.id)))
        : [];
      download(
        writePortable(board, images),
        "untangle-portable.zip",
        "application/zip",
      );
      setMessage(`Exported the graph and ${images.length} image previews.`);
    } catch {
      setMessage(
        "Could not export all previews. Nothing was downloaded; retry when storage is available.",
      );
    } finally {
      setBusy(false);
    }
  }
  async function uploadPending(images: PortableImage[]) {
    if (!cloud) throw new Error("Sign in to restore image previews.");
    const failures: PortableImage[] = [];
    // The graph must commit before reservation RPCs can attach images to its new IDs.
    let saved = false;
    for (let i = 0; i < 20; i++) {
      const remote = await readBoard(cloud.snapshot.workspaceId);
      if (
        images.every((image) =>
          remote.board.nodes.some((n) => n.id === image.itemId),
        )
      ) {
        saved = true;
        break;
      }
      await new Promise((r) => setTimeout(r, 500));
    }
    if (!saved)
      throw new Error(
        "The graph has not saved to cloud yet. Resolve any sync conflict, then retry the images.",
      );
    for (const image of images) {
      try {
        await previews.upload(
          image.itemId,
          new Blob([new Uint8Array(image.bytes)], { type: image.mime }),
        );
      } catch {
        failures.push(image);
      }
    }
    setPendingImages(failures);
    setMessage(
      failures.length
        ? `Graph restored. ${failures.length} previews could not upload. Free quota or reconnect, then retry; keep the original ZIP until complete.`
        : "Portable backup restored, including all previews.",
    );
  }
  async function importZip(file?: File) {
    if (!file) return;
    setBusy(true);
    try {
      if (file.size > 65_000_000) throw new Error("Archive exceeds 65 MB.");
      const parsed = readPortable(new Uint8Array(await file.arrayBuffer()));
      if (parsed.images.length && !canManagePreviews)
        throw new Error(
          "Only the workspace owner can restore images. Use a graph-only JSON backup.",
        );
      if (parsed.images.length && !cloud)
        throw new Error(
          "This archive contains private previews. Sign in before importing it, or use a graph-only JSON backup.",
        );
      if (parsed.images.length + previews.assets.length > 25)
        throw new Error(
          "Not enough preview slots. Remove unused previews before importing this archive.",
        );
      for (const image of parsed.images)
        await validateImage(
          new Blob([new Uint8Array(image.bytes)], { type: image.mime }),
        );
      if (
        !window.confirm(
          `Replace this canvas with ${parsed.board.nodes.length} cards and ${parsed.images.length} previews? Export your current work first.`,
        )
      )
        return;
      const imported = remap(parsed.board, parsed.images);
      setBoard(imported.board);
      setPendingImages(imported.images);
      if (imported.images.length) await uploadPending(imported.images);
      else setMessage("Graph restored from the portable backup.");
    } catch (e) {
      setMessage((e as Error).message);
    } finally {
      setBusy(false);
      if (zipInput.current) zipInput.current.value = "";
    }
  }
  const duplicate =
    capture &&
    board.nodes.some(
      (n) =>
        n.data.url && normalizeUrl(n.data.url) === normalizeUrl(capture.url),
    );
  function saveCapture(event: React.SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!capture) return;
    const f = new FormData(event.currentTarget);
    const title = String(f.get("title")).trim();
    const note = String(f.get("note") || "");
    if (!title || !safeUrl(capture.url)) return;
    if (board.nodes.length >= 3000) {
      setMessage("The canvas already has 3,000 cards.");
      return;
    }
    const id = crypto.randomUUID();
    setBoard((b) => ({
      ...b,
      nodes: [
        ...b.nodes,
        {
          id,
          type: "card",
          position: { x: 100, y: 100 },
          data: {
            kind: "bookmark",
            title,
            url: capture.url,
            note,
            emoji: "🔗",
            tags: capture.tags,
            readLater: true,
            archived: false,
          },
        },
      ],
    }));
    sessionStorage.removeItem("untangle.capture");
    setCapture(null);
    setMessage("Added to this canvas. Check its save status before closing.");
  }
  return (
    <>
      <button className="account-button" onClick={() => setOpen(true)}>
        Capture & import
      </button>
      {open && (
        <aside className="capture-panel" aria-label="Capture and portability">
          <button
            className="panel-close"
            aria-label="Close capture and import"
            disabled={busy}
            onClick={() => {
              sessionStorage.removeItem("untangle.capture.error");
              setOpen(false);
            }}
          >
            ×
          </button>
          <h2>Keep your discoveries</h2>
          <p>
            Capture from the extension, merge browser bookmarks, or move a
            complete canvas.
          </p>
          {capture && (
            <form onSubmit={saveCapture}>
              <h3>Review captured link</h3>
              <p className="capture-url">{capture.url}</p>
              {duplicate && (
                <p role="status">
                  This link already exists. Saving adds another copy.
                </p>
              )}
              <label>
                Captured title
                <input
                  name="title"
                  defaultValue={capture.title}
                  maxLength={180}
                  required
                />
              </label>
              <label>
                Captured note
                <textarea
                  name="note"
                  defaultValue={capture.note}
                  maxLength={2000}
                />
              </label>
              <p>Tags: {capture.tags.join(", ") || "none"}</p>
              <button className="primary">
                {duplicate ? "Save another copy" : "Save captured link"}
              </button>
              <button
                type="button"
                onClick={() => {
                  sessionStorage.removeItem("untangle.capture");
                  setCapture(null);
                }}
              >
                Discard capture
              </button>
            </form>
          )}
          <div className="capture-buttons">
            <button disabled={busy} onClick={() => htmlInput.current?.click()}>
              Import browser HTML
            </button>
            <button disabled={busy} onClick={() => void exportZip()}>
              Export portable ZIP
            </button>
            <button disabled={busy} onClick={() => zipInput.current?.click()}>
              Import portable ZIP
            </button>
          </div>
          <p>
            JSON export in the header contains graph data only. Portable ZIP
            includes ready previews attached to current cards.
          </p>
          {parsed && (
            <section aria-label="Review bookmark import">
              <h3>Review {parsed.links.length} bookmarks</h3>
              <p>
                {parsed.links.filter((l) => l.duplicate).length} duplicates ·{" "}
                {parsed.skipped} unsupported links skipped · {parsed.shortened}{" "}
                long entries shortened to fit limits
              </p>
              <div className="capture-buttons">
                <button
                  onClick={() =>
                    setSelected(
                      new Set(
                        parsed.links
                          .filter((l) => !l.duplicate)
                          .map((l) => l.id),
                      ),
                    )
                  }
                >
                  Select new links
                </button>
                <button onClick={() => setSelected(new Set())}>
                  Clear selection
                </button>
              </div>
              <ul className="import-review">
                {parsed.links.slice(page * 50, page * 50 + 50).map((link) => (
                  <li key={link.id}>
                    <label>
                      <input
                        type="checkbox"
                        checked={selected.has(link.id)}
                        onChange={(e) =>
                          setSelected((previous) => {
                            const next = new Set(previous);
                            if (e.target.checked) next.add(link.id);
                            else next.delete(link.id);
                            return next;
                          })
                        }
                      />
                      <span>
                        {link.title}
                        {link.duplicate ? " (duplicate)" : ""}
                        <small>{link.url}</small>
                        <small>{link.folders.join(" / ")}</small>
                      </span>
                    </label>
                  </li>
                ))}
              </ul>
              <div className="pagination">
                <button disabled={!page} onClick={() => setPage((p) => p - 1)}>
                  Previous imports
                </button>
                <button
                  disabled={(page + 1) * 50 >= parsed.links.length}
                  onClick={() => setPage((p) => p + 1)}
                >
                  Next imports
                </button>
              </div>
              <button
                className="primary"
                disabled={!selected.size}
                onClick={() => {
                  try {
                    const next = mergeBookmarks(
                      board,
                      parsed.links.filter((l) => selected.has(l.id)),
                    );
                    setBoard(next);
                    setMessage(
                      `Merged ${selected.size} bookmarks. Existing cards were kept.`,
                    );
                    setParsed(null);
                  } catch (e) {
                    setMessage((e as Error).message);
                  }
                }}
              >
                Merge {selected.size} selected bookmarks
              </button>
            </section>
          )}
          {!!pendingImages.length && (
            <button
              disabled={busy}
              onClick={async () => {
                setBusy(true);
                try {
                  await uploadPending(pendingImages);
                } catch (e) {
                  setMessage((e as Error).message);
                } finally {
                  setBusy(false);
                }
              }}
            >
              Retry {pendingImages.length} image uploads
            </button>
          )}
          {cloud && canManagePreviews && (
            <section>
              <h3>Private image previews</h3>
              <p>
                {previews.assets.length} / 25 reserved slots · up to 2 MiB per
                image
              </p>
              {previews.error && <p>{previews.error}</p>}
              <p>
                Add an image from a saved card’s editor. Deleted cards keep
                their images for undo until you remove them here.
              </p>
              {previews.assets.map((asset) => (
                <div className="preview-row" key={asset.id}>
                  <span>
                    {asset.url && (
                      <img
                        src={asset.url}
                        alt="Stored preview"
                        className="preview-thumb"
                      />
                    )}
                    {board.nodes.find((n) => n.id === asset.item_id)?.data
                      .title || "Unattached preview"}{" "}
                    · {asset.state}
                  </span>
                  <button
                    disabled={busy}
                    onClick={async () => {
                      if (
                        !window.confirm(
                          "Permanently remove this preview file? Graph undo cannot restore it.",
                        )
                      )
                        return;
                      setBusy(true);
                      try {
                        await previews.remove(asset);
                        setMessage("Preview removed.");
                      } catch {
                        setMessage(
                          "Could not remove preview. Retry to release its quota.",
                        );
                      } finally {
                        setBusy(false);
                      }
                    }}
                  >
                    Remove preview
                  </button>
                </div>
              ))}
            </section>
          )}
          {message && <p role="status">{message}</p>}
          <input
            hidden
            ref={htmlInput}
            type="file"
            accept="text/html,.html,.htm"
            onChange={(e) => void htmlFile(e.target.files?.[0])}
          />
          <input
            hidden
            ref={zipInput}
            type="file"
            accept="application/zip,.zip"
            onChange={(e) => void importZip(e.target.files?.[0])}
          />
        </aside>
      )}
    </>
  );
}
export function PreviewUpload({
  canManagePreviews = true,
  itemId,
  cloud,
  previews,
  onError,
}: {
  itemId: string;
  canManagePreviews?: boolean;
  cloud?: CloudConnection;
  previews: Previews;
  onError: (message: string) => void;
}) {
  const [busy, setBusy] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const asset = previews.assets.find((a) => a.item_id === itemId);
  if (!canManagePreviews)
    return <p>Image previews are managed by the workspace owner.</p>;
  return (
    <div className="preview-upload">
      <p>
        {cloud
          ? "Optional private image · PNG, JPEG or WebP · 2 MiB maximum"
          : "Sign in to attach an optional private image preview."}
      </p>
      {cloud && canManagePreviews && (
        <>
          <button
            type="button"
            disabled={busy || !!asset}
            onClick={() => input.current?.click()}
          >
            {busy
              ? "Uploading…"
              : asset
                ? "Preview attached — manage in Capture & import"
                : "Upload image preview"}
          </button>
          <input
            hidden
            ref={input}
            type="file"
            accept="image/png,image/jpeg,image/webp"
            onChange={async (e) => {
              const file = e.target.files?.[0];
              if (!file) return;
              setBusy(true);
              try {
                await previews.upload(itemId, file);
                onError("");
              } catch (error) {
                onError(
                  (error as Error).message || "Could not upload preview.",
                );
              } finally {
                setBusy(false);
                if (input.current) input.current.value = "";
              }
            }}
          />
        </>
      )}
    </div>
  );
}
