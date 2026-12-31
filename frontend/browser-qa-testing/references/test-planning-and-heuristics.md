# Test Planning & Exploratory Heuristics

## 1. Risk-Based Journey Selection

Focus interactive QA time where regressions hurt most:

1. **Changed & Adjacent Flows:** Any page, component, or action modified in the current task, plus its parent/child routes.
2. **Core Happy Paths:** Primary user workflows (sign-in → create → view → edit → delete).
3. **State & Persistence Boundaries:**
   - Reloading (`F5`) mid-flow or immediately after a mutation.
   - Navigating away and back (browser Back/Forward, sidebar links, breadcrumbs).
   - Empty states (0 items, search with no matches) vs populated states.

## 2. Interactive Input Heuristics

When testing forms, search bars, and editors, probe these boundaries:

- **Empty / Whitespace:** Submit required fields empty or with only spaces.
- **Invalid Formats:** Malformed emails, negative numbers, non-JSON in JSON fields, oversized files.
- **Special Characters:** Quotes, unicode, long strings (check truncation and overflow).
- **Cancel / Escape:** Open a modal or edit form, make partial changes, click Cancel or press `Esc`, and verify no partial mutation occurred.
- **Nested Overlays & Selection Counts:** When opening a modal from a popover/menu, confirm the parent popover closes behind the modal and menu badge counts match the dialog's selected count.
- **Breadcrumb & Route Guards:** Click intermediate breadcrumb links (not just the current page label), and test encoded, malformed, and nonexistent IDs to confirm clean 400/404 settlement instead of 500s or infinite skeletons.
- **Multi-File / Tab Editor Isolation:** Edit one item in a multi-file or multi-tab editor, switch to another item and back, and verify contents stay isolated.
- **One-Shot Callback Query Params:** After loading status/error redirect URLs (e.g., `?oauth=connected`, `?error=...`), confirm the feedback banner/toast appears once and the parameters are stripped from the URL so reload does not replay them.
- **Search Filter & Reset:** On searchable lists, verify a matching query narrows rows, a non-matching query shows the empty state, and clearing restores the original count.
- **Copy / Fork Persistence:** When testing duplicate or fork actions, reload the derived record (`F5`) to confirm both content and parent lineage persist, then delete the original and all derived records during cleanup.
- **Rapid / Repeated Actions:** Double-click submit buttons (verify loading/disabled state prevents duplicate requests).
- **Visual Canvas Placement & Draft Header Sync:** When adding multiple nodes to a visual canvas, verify new nodes do not spawn overlapping each other (blocking pointer clicks until auto-layout), and confirm renaming a draft entity in a settings tab updates the editor header before saving.
- **Graph Editing and Fit:** Exercise edge removal and recreation separately; verify endpoint direction and named handles after save and reload, not just an edge count. For Fit View, compare every node's bounds with the canvas clipping container on a graph large enough to reach the minimum zoom. A successful click or viewport-width check does not prove all nodes fit.
- **Invalid Persisted Graphs:** Where imports or older records can contain invalid graphs, test the execution entry point as well as editor save validation. Record whether a run was accepted, whether any nodes executed, and whether the final error identifies the correction. A failed run does not prove launch was blocked.
- **Scope/Filter Tabs & Empty States:** Verify URL-synced filter tabs persist across reload (`F5`), use consistent query-parameter naming across sibling list pages, display filter-specific empty states (not generic creation copy), and do not leave contradictory options active in coexisting secondary filter rails.

## 3. Clean-Up Discipline

- When testing toggles or edits on existing records, restore them to their original state before finishing.
- If creating temporary records for QA, use IDs matching the route's expected format (e.g., valid UUIDs for UUID-validated detail routes or breadcrumb resolvers) so synthetic IDs do not cause false-negative failures, and delete them afterward or clearly label them as test artifacts.
- Keep fixture IDs and sanitized evidence outside ephemeral browser sessions while testing. After an interrupted session, wait for list hydration before deciding a fixture is absent, and verify cleanup independently.
