# Performance Guardrails

These rules are here to keep the web app responsive as data volume grows.

## Tables

- Use `virtual` on Ant Design tables that can grow beyond a short modal-sized list.
- Add bounded `scroll.y` for virtualized tables so the browser does not paint the full dataset.
- Prefer `scroll.x: 'max-content'` on wide operational tables.

## Search And Filtering

- Use `useDeferredValue` for free-text search on larger lists.
- Memoize filtered rows, derived indexes, and large option arrays with `useMemo`.
- Avoid rebuilding `Select` options inline on every render for customers, suppliers, parts, employees, and account heads.

## Polling

- Pause polling when the page is hidden with `document.visibilityState`.
- Keep header polling conservative.
- Do not add new polling unless the information is truly operationally urgent.

## Reports

- Keep heavy report shaping behind `useMemo`.
- Lazy-load report subviews.
- Avoid building large printable HTML structures on unrelated state changes.

## Services / Sales / Finance

- Virtualize queue, register, and review tables by default.
- Avoid repeated array scans inside render; build lookup maps with `useMemo` when the list is reused.
- Keep destructive actions in detail views where possible to reduce row clutter and redraw pressure.

## After Large UI Changes

- Run:
  - `npm run build --workspace @bmp/web`
  - `npm run build --workspace @bmp/api`
- Check the biggest emitted chunks and confirm no new heavy dependency was pulled into the main app path.
- If a large library is necessary, lazy-load it whenever possible.
