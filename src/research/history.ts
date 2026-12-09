import { useCallback, useReducer, type SetStateAction } from "react";
import { boardText, parseBoard, type Board } from "../model";
import { pruneResearch } from "./graph";
type State = {
  board: Board;
  past: Board[];
  future: Board[];
  group: Board | null;
};
type Action =
  | { type: "change" | "replace" | "transient"; value: SetStateAction<Board> }
  | { type: "undo" | "redo" | "begin" | "end" };
function content(board: Board) {
  return boardText({ ...board, viewport: undefined });
}
const clean = (b: Board) => parseBoard(boardText(b));
export function historyReducer(state: State, action: Action): State {
  if (action.type === "undo" || action.type === "redo") {
    const source = action.type === "undo" ? state.past : state.future;
    if (!source.length) return state;
    const previous = source[source.length - 1];
    const current = clean(state.board);
    return {
      board: { ...previous, viewport: state.board.viewport },
      past:
        action.type === "undo"
          ? state.past.slice(0, -1)
          : [...state.past, current],
      future:
        action.type === "redo"
          ? state.future.slice(0, -1)
          : [...state.future, current],
      group: null,
    };
  }
  if (action.type === "begin") return { ...state, group: clean(state.board) };
  if (action.type === "end")
    return {
      ...state,
      past:
        state.group && content(state.group) !== content(state.board)
          ? [...state.past, state.group].slice(-50)
          : state.past,
      future:
        state.group && content(state.group) !== content(state.board)
          ? []
          : state.future,
      group: null,
    };
  if (!("value" in action)) return state;
  const next = pruneResearch(
    typeof action.value === "function"
      ? action.value(state.board)
      : action.value,
  );
  if (action.type === "replace")
    return { board: next, past: [], future: [], group: null };
  if (
    action.type === "transient" ||
    state.group ||
    content(next) === content(state.board)
  )
    return { ...state, board: next };
  return {
    board: next,
    past: [...state.past, clean(state.board)].slice(-50),
    future: [],
    group: null,
  };
}
export function useBoardHistory(initial: Board) {
  const [state, dispatch] = useReducer(historyReducer, {
    board: initial,
    past: [],
    future: [],
    group: null,
  });
  const setBoard = useCallback(
    (value: SetStateAction<Board>) => dispatch({ type: "change", value }),
    [],
  );
  const replaceBoard = useCallback(
    (value: SetStateAction<Board>) => dispatch({ type: "replace", value }),
    [],
  );
  const transient = useCallback(
    (value: SetStateAction<Board>) => dispatch({ type: "transient", value }),
    [],
  );
  return {
    board: state.board,
    setBoard,
    replaceBoard,
    transient,
    undo: useCallback(() => dispatch({ type: "undo" }), []),
    redo: useCallback(() => dispatch({ type: "redo" }), []),
    begin: () => dispatch({ type: "begin" }),
    end: () => dispatch({ type: "end" }),
    canUndo: state.past.length > 0,
    canRedo: state.future.length > 0,
  };
}
