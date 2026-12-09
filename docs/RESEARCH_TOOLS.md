# Phase 3: research tools

## Organize and revisit

Open **Trails & views** to create a named trail. Cards can belong to multiple trails: edit a card and select its trail checkboxes. New cards inherit the currently selected trail. Rename or delete the selected trail in the same panel; deleting a trail keeps its cards.

Switch to **Library** to browse a paginated list. Combine text search with trail, tag and reading-status filters. **Read later**, **Mark as read**, **Archive** and **Unarchive** work directly from each row. Archived cards remain in exports and cloud backups and appear under Archived or All items. Reading status is independent of custom tag labels.

Choose **Explore connections** on a library card to focus its immediate neighbors. **Expand related** adds another hop, up to three. Reset filters returns to the active library. **Save current view** captures filters, focus, viewport and card positions; select its name later to restore them. Saved layouts affect existing cards only; cards created later remain in place. Search text is not part of a saved view.

## Keyboard and recovery

Library buttons and the **Connections** panel provide an alternative to dragging. Tab to an Edit button and press Enter; the title receives focus. In Connections, select source and destination cards, enter a relationship, and submit. Existing relationships can be edited or deleted in the same panel.

Undo uses Ctrl/Command+Z; redo uses Ctrl/Command+Shift+Z or Ctrl/Command+Y. Toolbar buttons are also available. Shortcuts do not intercept text inputs, which retain native text undo. A drag is one undo step. Card deletion restores incident edges and memberships when undone. History keeps up to 50 changes in memory; it is not persisted across reloads. Loading a different remote board clears local undo history so undo cannot silently restore an obsolete remote snapshot. Metadata refreshes that leave the graph unchanged preserve history. Pan/zoom and selection do not create undo entries.

## Upgrade and persistence

JSON exports now use board version 2. Version 1 imports and existing browser data migrate automatically, retaining the original storage key. Legacy Read later tags initialize reading status; subsequent explicit status changes take precedence. Trails, saved views and card status use the same atomic cloud save, revision checks, drafts and backup system as the graph.

For an existing Supabase deployment, apply the second migration before publishing this frontend:

```sh
npx supabase db push
```

`202612080002_research.sql` adds workspace research state, upgrades existing card statuses, and wraps the original atomic graph writer. Both endpoints of connections and all trail/view item references must belong to the submitted workspace board. Internal legacy functions cannot be called by clients. Older clients are rejected when saving would discard research state. Existing version 1 backups remain readable; restore through the updated frontend migrates them to version 2.

## Performance and limits

The graph renders at most 250 cards from the current filters and only mounts visible graph elements. Focused and search-matching cards are prioritized. A visible notice explains the limit. Library pages contain 50 cards, relationship pages 25, with full-board filtering and search. Up to 100 trails and 30 saved views are accepted; the existing board limits remain 3,000 cards, 10,000 edges and 10 MB per import/cloud save.

A repeatable Chromium development-build profile with 1,000 synthetic cards reached the library in about 2.4 seconds and found the final card in about 0.33 seconds in this workspace. These are observed timings, not performance guarantees; device speed, content and hosting affect results. The profile is part of `tests/research.spec.ts` and emits a JSON attachment with fresh measurements. Whole-board serialization, saves and in-memory undo remain scaling limits; this phase does not introduce collaborative incremental graph operations.
