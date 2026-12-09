import { test, expect } from "@playwright/test";
import { parseBoard, exampleBoard, boardText, type Board } from "../src/model";
import { historyReducer } from "../src/research/history";
import { filterCards, pruneResearch, relatedIds } from "../src/research/graph";
import { defaultFilters } from "../src/research/types";
test("v1 migrates read-later tags and preserves v2 trails, status and views", () => {
  const old = { ...exampleBoard, version: 1 };
  const migrated = parseBoard(JSON.stringify(old));
  expect(migrated.version).toBe(2);
  expect(migrated.nodes.find((n) => n.id === "c")?.data.readLater).toBe(true);
  const board: Board = {
    ...migrated,
    trails: [{ id: "t", name: "Research", itemIds: ["a", "c"] }],
    viewport: { x: 20, y: 40, zoom: 0.8 },
    views: [
      {
        ...defaultFilters,
        id: "v",
        name: "Focus",
        trailId: "t",
        focusId: "a",
        viewport: { x: 20, y: 40, zoom: 0.8 },
        positions: [{ id: "a", x: 10, y: 20 }],
      },
    ],
  };
  expect(parseBoard(boardText(board))).toEqual(
    parseBoard(JSON.stringify(board)),
  );
  expect(() =>
    parseBoard(
      JSON.stringify({
        ...board,
        trails: [{ id: "t", name: "Invalid", itemIds: ["unknown"] }],
      }),
    ),
  ).toThrow("Invalid trail");
  expect(() =>
    parseBoard(
      JSON.stringify({ ...board, viewport: { x: 0, y: 0, zoom: 100 } }),
    ),
  ).toThrow("Invalid viewport");
});
test("related subgraphs, intersecting filters and pruning references", () => {
  const board = parseBoard(JSON.stringify(exampleBoard));
  expect([...relatedIds(board, "b", 1)].sort()).toEqual(["a", "b"]);
  expect([...relatedIds(board, "b", 2)].sort()).toEqual(["a", "b", "c"]);
  expect(
    filterCards(board, { ...defaultFilters, status: "readLater" }).map(
      (n) => n.id,
    ),
  ).toEqual(["c"]);
  const expanded = {
    ...board,
    trails: [{ id: "t", name: "Trail", itemIds: ["a", "b"] }],
    views: [
      {
        ...defaultFilters,
        id: "v",
        name: "View",
        focusId: "a",
        trailId: "t",
        viewport: { x: 0, y: 0, zoom: 1 },
        positions: [{ id: "a", x: 10, y: 20 }],
      },
    ],
  };
  expect(
    filterCards(expanded, {
      ...defaultFilters,
      trailId: "t",
      tag: "Important",
    }).map((n) => n.id),
  ).toEqual(["a"]);
  const pruned = pruneResearch({
    ...expanded,
    nodes: expanded.nodes.filter((n) => n.id !== "a"),
  });
  expect(pruned.edges).toHaveLength(0);
  expect(pruned.trails?.[0].itemIds).toEqual(["b"]);
  expect(pruned.views?.[0].focusId).toBe("");
  expect(pruned.views?.[0].positions).toEqual([]);
});
test("one undo restores a complete drag, deletion and trail membership; remote replacement clears history", () => {
  const board = parseBoard(JSON.stringify(exampleBoard));
  let state = {
    board,
    past: [] as Board[],
    future: [] as Board[],
    group: null as Board | null,
  };
  state = historyReducer(state, { type: "begin" });
  for (let x = 0; x < 50; x++)
    state = historyReducer(state, {
      type: "transient",
      value: (b) => ({
        ...b,
        nodes: b.nodes.map((n) =>
          n.id === "a" ? { ...n, position: { x, y: 0 } } : n,
        ),
      }),
    });
  state = historyReducer(state, { type: "end" });
  expect(state.past).toHaveLength(1);
  state = historyReducer(state, { type: "undo" });
  expect(state.board.nodes[0].position).toEqual(board.nodes[0].position);
  state = historyReducer(state, { type: "redo" });
  expect(state.board.nodes[0].position.x).toBe(49);
  state = historyReducer(state, {
    type: "change",
    value: (b) => ({
      ...b,
      trails: [{ id: "t", name: "Trail", itemIds: ["a"] }],
    }),
  });
  state = historyReducer(state, {
    type: "change",
    value: (b) => ({ ...b, nodes: b.nodes.filter((n) => n.id !== "a") }),
  });
  expect(state.board.edges).toHaveLength(0);
  state = historyReducer(state, { type: "undo" });
  expect(state.board.edges).toHaveLength(2);
  expect(state.board.trails?.[0].itemIds).toEqual(["a"]);
  state = historyReducer(state, { type: "replace", value: board });
  expect(state.past).toHaveLength(0);
  expect(state.future).toHaveLength(0);
});
