import type { Board, Card } from "../model";
import type { Filters } from "./types";
export function relatedIds(board: Board, root: string, depth: number) {
  const adjacent = new Map<string, string[]>();
  for (const edge of board.edges) {
    for (const [a, b] of [
      [edge.source, edge.target],
      [edge.target, edge.source],
    ]) {
      const list = adjacent.get(a) || [];
      list.push(b);
      adjacent.set(a, list);
    }
  }
  const found = new Set([root]);
  let frontier = [root];
  for (let level = 0; level < depth; level++) {
    const next: string[] = [];
    for (const id of frontier)
      for (const neighbor of adjacent.get(id) || []) {
        if (!found.has(neighbor)) {
          found.add(neighbor);
          next.push(neighbor);
        }
      }
    frontier = next;
  }
  return found;
}
export function matchesQuery(node: Card, query: string) {
  return `${node.data.title} ${node.data.note} ${node.data.tags.join(" ")} ${node.data.url}`
    .toLowerCase()
    .includes(query.toLowerCase());
}
export function filterCards(board: Board, filters: Filters, query = "") {
  const trail = filters.trailId
    ? new Set(
        board.trails?.find((t) => t.id === filters.trailId)?.itemIds || [],
      )
    : null;
  const related = filters.focusId
    ? relatedIds(board, filters.focusId, filters.depth)
    : null;
  return board.nodes.filter(
    (n) =>
      (!trail || trail.has(n.id)) &&
      (!related || related.has(n.id)) &&
      (!filters.tag || n.data.tags.includes(filters.tag)) &&
      (filters.status === "all" ||
        (filters.status === "archived"
          ? n.data.archived
          : !n.data.archived &&
            (filters.status !== "readLater" || n.data.readLater))) &&
      matchesQuery(n, query),
  );
}
// Membership and saved-layout references cannot outlive their card/trail.
export function pruneResearch(board: Board): Board {
  const ids = new Set(board.nodes.map((n) => n.id));
  const trailIds = new Set((board.trails || []).map((t) => t.id));
  return {
    ...board,
    edges: board.edges.filter((e) => ids.has(e.source) && ids.has(e.target)),
    trails: (board.trails || []).map((t) => ({
      ...t,
      itemIds: t.itemIds.filter((id) => ids.has(id)),
    })),
    views: (board.views || []).map((v) => ({
      ...v,
      trailId: trailIds.has(v.trailId) ? v.trailId : "",
      focusId: ids.has(v.focusId) ? v.focusId : "",
      positions: v.positions.filter((p) => ids.has(p.id)),
    })),
  };
}
