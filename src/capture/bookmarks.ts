import { parse, type DefaultTreeAdapterMap } from "parse5";
import { safeUrl, type Board, type Card } from "../model";
type HtmlNode = DefaultTreeAdapterMap["node"];
export type ImportedLink = {
  id: string;
  title: string;
  url: string;
  note: string;
  folders: string[];
  duplicate: boolean;
};
export function normalizeUrl(value: string) {
  const url = new URL(value);
  for (const key of [...url.searchParams.keys()])
    if (/^utm_/i.test(key) || ["fbclid", "gclid"].includes(key.toLowerCase()))
      url.searchParams.delete(key);
  return url.href;
}
const children = (n: HtmlNode): HtmlNode[] =>
  "childNodes" in n ? n.childNodes : [];
const tag = (n: HtmlNode) => ("tagName" in n ? n.tagName : "");
const text = (n: HtmlNode): string =>
  n.nodeName === "#text"
    ? (n as DefaultTreeAdapterMap["textNode"]).value
    : children(n).map(text).join("");
export function parseBookmarkHtml(html: string, board: Board) {
  if (new TextEncoder().encode(html).length > 10_000_000)
    throw new Error("Bookmark HTML must be smaller than 10 MB.");
  const known = new Set(
    board.nodes.filter((n) => n.data.url).map((n) => normalizeUrl(n.data.url)),
  );
  const links: ImportedLink[] = [];
  let skipped = 0;
  let shortened = 0;
  let last: ImportedLink | undefined;
  function walk(node: HtmlNode, folders: string[]) {
    const heading = children(node).find((n) => tag(n) === "h3");
    const path = heading
      ? [...folders, text(heading).trim()].filter(Boolean)
      : folders;
    if (tag(node) === "a") {
      const raw =
        "attrs" in node ? node.attrs.find((a) => a.name === "href")?.value : "";
      const url = raw && safeUrl(raw);
      if (!url || url.length > 4096) {
        skipped++;
        last = undefined;
        return;
      }
      const title = text(node).trim() || new URL(url).hostname;
      if (title.length > 180 || path.join(" / ").length > 100) shortened++;
      const normalized = normalizeUrl(url);
      last = {
        id: crypto.randomUUID(),
        title: title.slice(0, 180),
        url,
        note: "",
        folders: path,
        duplicate: known.has(normalized),
      };
      known.add(normalized);
      links.push(last);
      if (links.length > 3000)
        throw new Error("Import at most 3,000 bookmarks per file.");
      return;
    }
    if (tag(node) === "dd" && last) {
      const note = text(node).trim();
      last.note = note.slice(0, 100000);
      if (note.length > 100000) shortened++;
      return;
    }
    if (["script", "style", "iframe", "object"].includes(tag(node))) return;
    for (const child of children(node)) walk(child, path);
  }
  walk(parse(html), []);
  return { links, skipped, shortened };
}
export function mergeBookmarks(board: Board, links: ImportedLink[]): Board {
  if (board.nodes.length + links.length > 3000)
    throw new Error(
      "This selection exceeds the 3,000-card limit. Choose fewer bookmarks.",
    );
  const trails = (board.trails || []).map((t) => ({
    ...t,
    itemIds: [...t.itemIds],
  }));
  const nodes = links.map((link, index): Card => {
    const id = crypto.randomUUID();
    const folder = link.folders.join(" / ").slice(0, 100);
    if (folder) {
      let trail = trails.find((t) => t.name === folder);
      if (!trail) {
        trail = { id: crypto.randomUUID(), name: folder, itemIds: [] };
        trails.push(trail);
      }
      trail.itemIds.push(id);
    }
    return {
      id,
      type: "card",
      position: {
        x: (index % 5) * 310,
        y:
          (board.nodes.length
            ? Math.max(...board.nodes.map((n) => n.position.y)) + 300
            : 0) +
          Math.floor(index / 5) * 300,
      },
      data: {
        kind: "bookmark",
        title: link.title,
        url: link.url,
        note: link.note,
        emoji: "🔗",
        tags: [],
        readLater: true,
        archived: false,
      },
    };
  });
  if (trails.length > 100)
    throw new Error(
      "This selection exceeds the 100-trail limit. Import fewer folders.",
    );
  return { ...board, nodes: [...board.nodes, ...nodes], trails };
}
export type Capture = {
  version: 1;
  url: string;
  title: string;
  note: string;
  tags: string[];
};
export function decodeCapture(hash: string): Capture | null {
  if (!hash.startsWith("#capture=")) return null;
  if (hash.length > 18000) throw new Error("Capture is too large.");
  const bytes = Uint8Array.from(
    atob(hash.slice(9).replaceAll("-", "+").replaceAll("_", "/")),
    (c) => c.charCodeAt(0),
  );
  const data = JSON.parse(new TextDecoder().decode(bytes));
  if (
    data.version !== 1 ||
    typeof data.url !== "string" ||
    !safeUrl(data.url) ||
    data.url.length > 4096 ||
    typeof data.title !== "string" ||
    !data.title.trim() ||
    data.title.length > 180 ||
    typeof data.note !== "string" ||
    data.note.length > 2000 ||
    !Array.isArray(data.tags) ||
    data.tags.length > 20 ||
    !data.tags.every((t: unknown) => typeof t === "string" && t.length <= 100)
  )
    throw new Error("Invalid captured bookmark.");
  return {
    version: 1,
    url: data.url,
    title: data.title,
    note: data.note,
    tags: data.tags,
  };
}
