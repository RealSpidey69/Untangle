/* oxlint-disable react/set-state-in-effect -- Synchronizes local and remote repositories and their status. */
import { useBoardHistory } from "../research/history";
import { useCallback, useEffect, useRef, useState } from "react";
import { emptyBoard, parseBoard, storageKey, type Board } from "../model";
import {
  boardText,
  readBoard,
  saveBoard,
  type CloudConnection,
} from "./client";
type Pending = { text: string; revision: number; mutation: string };
type Draft = { board: Board; revision: number; pending: Pending | null };
function initialize(cloud?: CloudConnection) {
  const key = cloud
    ? `untangle.draft.${cloud.userId}.${cloud.snapshot.workspaceId}`
    : storageKey;
  try {
    const raw = localStorage.getItem(key);
    if (!cloud)
      return {
        board: raw ? parseBoard(raw) : emptyBoard,
        error: "",
        conflict: false,
        revision: 0,
        pending: null,
      };
    if (raw && cloud.snapshot.role !== "viewer") {
      const draft = JSON.parse(raw) as Draft;
      const board = parseBoard(JSON.stringify(draft.board));
      if (!Number.isSafeInteger(draft.revision) || draft.revision < 0)
        throw new Error("Invalid draft");
      if (boardText(board) !== boardText(cloud.snapshot.board))
        return {
          board,
          error: "Recovered unsynced edits from this browser.",
          conflict: draft.revision !== cloud.snapshot.revision,
          revision: draft.revision,
          pending: draft.pending,
        };
    }
    return {
      board: cloud.snapshot.board,
      error: "",
      conflict: false,
      revision: cloud.snapshot.revision,
      pending: null,
    };
  } catch {
    return {
      board: cloud?.snapshot.board || emptyBoard,
      error:
        "Saved browser data could not be read. It has not been overwritten. Import a backup to continue.",
      conflict: false,
      revision: cloud?.snapshot.revision || 0,
      pending: null,
      blocked: true,
    };
  }
}
export function useBoard(cloud?: CloudConnection) {
  const [initial] = useState(() => initialize(cloud));
  const history = useBoardHistory(initial.board);
  const { board, replaceBoard, setBoard: changeBoard } = history;
  const [role, setRole] = useState(cloud?.snapshot.role || "owner");
  const [revoked, setRevoked] = useState(false);
  const readOnly = role === "viewer" || revoked;
  const setBoard = useCallback<typeof history.setBoard>(
    (value) => {
      if (!readOnly) changeBoard(value);
    },
    [readOnly, changeBoard],
  );
  const [error, setError] = useState(initial.error);
  const [canSave, setCanSave] = useState(!initial.blocked);
  const [conflict, setConflict] = useState(initial.conflict);
  const [status, setStatus] = useState(
    cloud ? "Cloud connected" : "Saved on this browser",
  );
  const [metadata, setMetadata] = useState(cloud?.snapshot.metadata || {});
  const [retry, setRetry] = useState(0);
  const [syncFailed, setSyncFailed] = useState(false);
  const base = useRef({
    revision: initial.revision,
    text: cloud ? boardText(cloud.snapshot.board) : boardText(initial.board),
  });
  const pending = useRef<Pending | null>(initial.pending);
  const busy = useRef(false);
  const current = useRef(board);
  useEffect(() => {
    current.current = board;
  }, [board]);
  const active = useRef(true);
  const conflictRef = useRef(conflict);
  useEffect(() => {
    conflictRef.current = conflict;
  }, [conflict]);
  const canSaveRef = useRef(canSave);
  useEffect(() => {
    canSaveRef.current = canSave;
  }, [canSave]);
  const draftKey = cloud
    ? `untangle.draft.${cloud.userId}.${cloud.snapshot.workspaceId}`
    : storageKey;
  const text = boardText(board);
  useEffect(() => {
    active.current = true;
    return () => {
      active.current = false;
    };
  }, []);
  useEffect(() => {
    if (!canSave || readOnly) return;
    if (!cloud) {
      try {
        localStorage.setItem(storageKey, text);
        setStatus("Saved on this browser");
      } catch {
        setError("Could not save locally. Export a backup to keep your work.");
        setStatus("Not saved");
      }
      return;
    }
    function draft() {
      try {
        localStorage.setItem(
          draftKey,
          JSON.stringify({
            board: current.current,
            revision: base.current.revision,
            pending: pending.current,
          }),
        );
      } catch {
        setError(
          "Browser backup failed. Keep this tab open until cloud saving succeeds, or export a backup.",
        );
      }
    }
    if (text === base.current.text && !pending.current) {
      try {
        localStorage.removeItem(draftKey);
      } catch {
        /* Cloud data is already saved. */
      }
      setStatus("Saved to cloud");
      return;
    }
    draft();
    if (conflict) {
      setStatus("Sync conflict — edits preserved");
      return;
    }
    if (syncFailed) {
      setStatus("Sync paused — retry when connected");
      return;
    }
    setStatus("Saving to cloud…");
    const timer = setTimeout(async () => {
      if (busy.current) return;
      busy.current = true;
      try {
        const operation = pending.current || {
          text: boardText(current.current),
          revision: base.current.revision,
          mutation: crypto.randomUUID(),
        };
        pending.current = operation;
        draft();
        const revision = await saveBoard(
          cloud.snapshot.workspaceId,
          operation.revision,
          operation.mutation,
          parseBoard(operation.text),
        );
        if (!active.current) return;
        base.current = { revision, text: operation.text };
        pending.current = null;
        if (boardText(current.current) === operation.text) {
          localStorage.removeItem(draftKey);
          setStatus("Saved to cloud");
        } else draft();
      } catch (e) {
        if (!active.current) return;
        if ((e as { code?: string }).code === "40001") {
          setConflict(true);
          setStatus("Sync conflict — edits preserved");
          setError(
            "This canvas changed on another device. Export your edits, then load the cloud version or explicitly replace it.",
          );
        } else if ((e as { code?: string }).code === "42501") {
          setRole("viewer");
          setSyncFailed(true);
          setError(
            "Your editing access changed. Local edits are preserved; reopen the workspace from Account.",
          );
        } else {
          setSyncFailed(true);
          setStatus("Sync paused — retry when connected");
          setError(
            "Cloud save failed. Your edits are kept on this browser when storage is available. Retry to reconnect.",
          );
        }
      } finally {
        busy.current = false;
        if (active.current) setRetry((n) => n + 1);
      }
    }, 600);
    return () => clearTimeout(timer);
  }, [text, canSave, cloud, conflict, retry, syncFailed, draftKey, readOnly]);
  useEffect(() => {
    if (!cloud) return;
    let canceled = false;
    const timer = setInterval(async () => {
      const before = base.current.text;
      try {
        const remote = await readBoard(cloud.snapshot.workspaceId);
        if (!canceled) setRole(remote.role || "owner");
        if (
          canceled ||
          busy.current ||
          !canSaveRef.current ||
          conflictRef.current ||
          pending.current ||
          boardText(current.current) !== before
        )
          return;
        base.current = {
          revision: remote.revision,
          text: boardText(remote.board),
        };
        setMetadata(remote.metadata);
        if (boardText(current.current) !== boardText(remote.board))
          replaceBoard(remote.board);
        setStatus("Saved to cloud");
      } catch (e) {
        if (!canceled && (e as { code?: string }).code === "42501")
          setRevoked(true);
        if (!canceled)
          setStatus("Cloud unavailable — edits will be kept locally");
      }
    }, 5000);
    return () => {
      canceled = true;
      clearInterval(timer);
    };
  }, [cloud, replaceBoard]);
  async function resolveConflict(replace: boolean) {
    if (!cloud || busy.current || (replace && readOnly)) return;
    if (
      !window.confirm(
        replace
          ? "Replace the cloud canvas with these edits? A recent cloud backup will remain available."
          : "Load the cloud canvas and discard these local edits? Export them first if you want to keep them.",
      )
    )
      return;
    busy.current = true;
    try {
      const remote = await readBoard(cloud.snapshot.workspaceId);
      base.current = {
        revision: remote.revision,
        text: boardText(remote.board),
      };
      pending.current = null;
      if (!replace) {
        if (boardText(current.current) !== boardText(remote.board))
          replaceBoard(remote.board);
        current.current = remote.board;
        localStorage.removeItem(draftKey);
      }
      setMetadata(remote.metadata);
      setConflict(false);
      setSyncFailed(false);
      setError("");
      setRetry((n) => n + 1);
    } catch {
      setError("Could not load the cloud canvas. Your edits are unchanged.");
    } finally {
      busy.current = false;
    }
  }
  return {
    ...history,
    transient: readOnly
      ? ((() => {}) as typeof history.transient)
      : history.transient,
    undo: readOnly ? () => {} : history.undo,
    redo: readOnly ? () => {} : history.redo,
    canUndo: !readOnly && history.canUndo,
    canRedo: !readOnly && history.canRedo,
    role,
    readOnly,
    revoked,
    board,
    setBoard,
    error,
    setError,
    canSave,
    setCanSave,
    status,
    metadata,
    conflict,
    syncFailed,
    resolveConflict,
    retrySync: () => {
      setSyncFailed(false);
      setRetry((n) => n + 1);
    },
  };
}
