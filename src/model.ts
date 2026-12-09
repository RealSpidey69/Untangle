import type { Edge, Node } from "@xyflow/react";
import type { Metadata } from "./cloud/client";
import type { Trail, SavedView, Viewport } from "./research/types";
export type CardData = {
  readLater?: boolean;
  archived?: boolean;
  metadata?: Metadata;
  title: string;
  url: string;
  note: string;
  emoji: string;
  tags: string[];
  kind: "bookmark" | "note";
  [key: string]: unknown;
};
export type Card = Node<CardData, "card">;
export type Board = {
  version: 2;
  nodes: Card[];
  edges: Edge[];
  trails?: Trail[];
  views?: SavedView[];
  viewport?: Viewport;
};
export const storageKey = "untangle.board.v1";
export const emptyBoard: Board = { version: 2, nodes: [], edges: [] };
export function safeUrl(value: string) {
  try {
    const url = new URL(value);
    return ["https:", "http:"].includes(url.protocol) ? url.href : null;
  } catch {
    return null;
  }
}
export function parseBoard(text: string): Board {
  const b = JSON.parse(text);
  if (
    !b ||
    ![1, 2].includes(b.version) ||
    !Array.isArray(b.nodes) ||
    !Array.isArray(b.edges) ||
    b.nodes.length > 3000 ||
    b.edges.length > 10000
  )
    throw new Error("Invalid backup format or board too large.");
  const ids = new Set<string>();
  const nodes = b.nodes.map((n: Card) => {
    if (
      !n ||
      typeof n.id !== "string" ||
      ids.has(n.id) ||
      !Number.isFinite(n.position?.x) ||
      !Number.isFinite(n.position?.y)
    )
      throw new Error("Invalid card.");
    ids.add(n.id);
    const d = n.data;
    if (
      !d ||
      !["bookmark", "note"].includes(d.kind) ||
      !["title", "url", "note", "emoji"].every(
        (k) => typeof d[k] === "string",
      ) ||
      (d.readLater !== undefined && typeof d.readLater !== "boolean") ||
      (d.archived !== undefined && typeof d.archived !== "boolean") ||
      !Array.isArray(d.tags) ||
      !d.tags.every((t) => typeof t === "string") ||
      (d.url && !safeUrl(d.url))
    )
      throw new Error("Invalid card content.");
    return {
      id: n.id,
      type: "card" as const,
      position: n.position,
      data: {
        title: d.title,
        url: d.url,
        note: d.note,
        emoji: d.emoji,
        tags: d.tags,
        kind: d.kind,
        readLater:
          d.readLater ?? d.tags.some((t) => t.toLowerCase() === "read later"),
        archived: d.archived ?? false,
      },
    };
  });
  const edgeIds = new Set<string>();
  const edges = b.edges.map((e: Edge) => {
    if (
      !e ||
      typeof e.id !== "string" ||
      edgeIds.has(e.id) ||
      !ids.has(e.source) ||
      !ids.has(e.target) ||
      e.source === e.target ||
      (e.label !== undefined && typeof e.label !== "string")
    )
      throw new Error("Invalid connection.");
    edgeIds.add(e.id);
    return {
      id: e.id,
      source: e.source,
      target: e.target,
      label: e.label,
      type: "default",
    };
  });
  const validId = (id: unknown) =>
    typeof id === "string" && id.length > 0 && id.length <= 200;
  const validName = (name: unknown) =>
    typeof name === "string" && name.trim().length > 0 && name.length <= 100;
  const validViewport = (v: Viewport) =>
    v &&
    Number.isFinite(v.x) &&
    Number.isFinite(v.y) &&
    Math.abs(v.x) <= 1e7 &&
    Math.abs(v.y) <= 1e7 &&
    Number.isFinite(v.zoom) &&
    v.zoom >= 0.2 &&
    v.zoom <= 2;
  if (
    b.trails !== undefined &&
    (!Array.isArray(b.trails) || b.trails.length > 100)
  )
    throw new Error("Invalid trails.");
  const trailIds = new Set<string>();
  const trails: Trail[] = (b.trails || []).map((t: Trail) => {
    if (
      !t ||
      !validId(t.id) ||
      trailIds.has(t.id) ||
      !validName(t.name) ||
      !Array.isArray(t.itemIds) ||
      t.itemIds.length > 3000 ||
      !t.itemIds.every((id) => ids.has(id)) ||
      new Set(t.itemIds).size !== t.itemIds.length
    )
      throw new Error("Invalid trail.");
    trailIds.add(t.id);
    return { id: t.id, name: t.name, itemIds: [...t.itemIds] };
  });
  if (b.views !== undefined && (!Array.isArray(b.views) || b.views.length > 30))
    throw new Error("Invalid saved views.");
  const viewIds = new Set<string>();
  const views: SavedView[] = (b.views || []).map((v: SavedView) => {
    if (
      !v ||
      !validId(v.id) ||
      viewIds.has(v.id) ||
      !validName(v.name) ||
      typeof v.trailId !== "string" ||
      (v.trailId && !trailIds.has(v.trailId)) ||
      typeof v.tag !== "string" ||
      v.tag.length > 100 ||
      !["active", "all", "readLater", "archived"].includes(v.status) ||
      typeof v.focusId !== "string" ||
      (v.focusId && !ids.has(v.focusId)) ||
      !Number.isInteger(v.depth) ||
      v.depth < 1 ||
      v.depth > 3 ||
      !validViewport(v.viewport) ||
      !Array.isArray(v.positions) ||
      v.positions.length > 3000
    )
      throw new Error("Invalid saved view.");
    const positions = new Set<string>();
    for (const p of v.positions) {
      if (
        !p ||
        !ids.has(p.id) ||
        positions.has(p.id) ||
        !Number.isFinite(p.x) ||
        !Number.isFinite(p.y) ||
        Math.abs(p.x) > 1e7 ||
        Math.abs(p.y) > 1e7
      )
        throw new Error("Invalid saved layout.");
      positions.add(p.id);
    }
    viewIds.add(v.id);
    return {
      id: v.id,
      name: v.name,
      trailId: v.trailId,
      tag: v.tag,
      status: v.status,
      focusId: v.focusId,
      depth: v.depth,
      viewport: { x: v.viewport.x, y: v.viewport.y, zoom: v.viewport.zoom },
      positions: v.positions.map((p) => ({ id: p.id, x: p.x, y: p.y })),
    };
  });
  if (b.viewport !== undefined && !validViewport(b.viewport))
    throw new Error("Invalid viewport.");
  return {
    version: 2,
    nodes,
    edges,
    trails,
    views,
    ...(b.viewport
      ? {
          viewport: { x: b.viewport.x, y: b.viewport.y, zoom: b.viewport.zoom },
        }
      : {}),
  };
}
export const exampleBoard: Board = {
  version: 2,
  nodes: [
    {
      id: "a",
      type: "card",
      position: { x: 100, y: 100 },
      data: {
        kind: "bookmark",
        emoji: "⚡",
        title: "Ideas deserve room to move.",
        url: "https://motion.dev",
        note: "A little inspiration for the next rabbit hole. Try dragging this card.",
        tags: ["Inspiration", "Important"],
      },
    },
    {
      id: "b",
      type: "card",
      position: { x: 500, y: 220 },
      data: {
        kind: "note",
        emoji: "💭",
        title: "Follow the interesting bits",
        url: "",
        note: "What if your bookmarks felt more like a sketchbook? Connect ideas, leave yourself a thought, and come back curious.",
        tags: ["Just a thought"],
      },
    },
    {
      id: "c",
      type: "card",
      position: { x: 100, y: 430 },
      data: {
        kind: "bookmark",
        emoji: "🌱",
        title: "A garden of connected ideas",
        url: "https://developer.mozilla.org",
        note: "Your next discovery starts with one good link.",
        tags: ["Read later"],
      },
    },
  ],
  edges: [
    {
      id: "ab",
      source: "a",
      target: "b",
      label: "sparked a thought",
      type: "default",
    },
    {
      id: "ac",
      source: "a",
      target: "c",
      label: "explore next",
      type: "default",
    },
  ],
};

export function boardText(board: Board) {
  const clean = parseBoard(JSON.stringify(board));
  clean.nodes.sort((a, b) => a.id.localeCompare(b.id));
  clean.edges.sort((a, b) => a.id.localeCompare(b.id));
  return JSON.stringify(clean);
}
