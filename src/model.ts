import type { Edge, Node } from "@xyflow/react";
import type { Metadata } from "./cloud/client";
export type CardData = {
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
export type Board = { version: 1; nodes: Card[]; edges: Edge[] };
export const storageKey = "untangle.board.v1";
export const emptyBoard: Board = { version: 1, nodes: [], edges: [] };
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
    b.version !== 1 ||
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
  return { version: 1, nodes, edges };
}
export const exampleBoard: Board = {
  version: 1,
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
