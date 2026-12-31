# UI guide (Solid 2.0 + TypeScript + Vite)

Stack: `solid-js` 2.0, `@solidjs/web`, `@solidjs/router` 2.0 (hash history). No other browser dependencies.
Read `node_modules/solid-js/CHEATSHEET.md` before writing any component: **Solid 2.0 is not Solid 1.x and not React.**

## Layout
- `src/features/<name>/ui/index.ts` exports `nav` (sidebar entry or `null`) and `routes` (absolute paths). Components are `lazy()` default exports in the same folder. The shell discovers folders with `import.meta.glob`.
- `src/ui/` shared components (`Modal`, `confirmDialog`, `Badge`, `DataTable`, `Field`, `PageHead`, `Tabs`, `toast`/`attempt`). `src/ui/lib/format.ts`: `money`, `fmtDate`, `debounce`, `download`.
- `src/ui/api/client.ts`: `http` (typed client over the server's route maps), `call()` (unwraps or throws `ApiError`), `errorMessage`, `fetchBytes`. `src/ui/api/types.ts`: `Json<"GET /api/orders">` is a route's response, `Body<"POST /api/orders">` its request body.
- Named types come from the feature's schemas: `import type { OrderDetail } from "../schemas.ts"`. Always `import type`: importing server code fails the build. If a type is missing or wrong, fix the server's schema, do not cast around it.
- Page-specific CSS goes in `src/features/<name>/ui/<name>.css`, imported from the component. Reuse existing classes in `src/ui/styles/app.css` first (`.card .tablewrap .filters .pagehead .badge .field .err .muted .small .empty .grid2 .ticket .chat .convlist .thread .msg .composer` etc.). Do not edit shared files.

## Rules
1. Strict CSP: no inline event attributes, no `style=` attributes or `style={{}}` props (use classes), no `innerHTML`, no `dangerouslySetInnerHTML`/`innerHTML=` props, no `eval`. Personal data is rendered only as text.
2. Never destructure props. Read `props.x` in JSX/memos/effects. Pass values (`value={count()}`) not accessors.
3. Types: no `any`, no `as` casts to silence the compiler, no `@ts-ignore`. API shapes come from the server's schemas. `pnpm typecheck` must pass.
4. Money is integer cents; display with `money()`. Dates are ISO strings; display with `fmtDate()`.
5. Permissions: hide actions with `useSession().can("orders:write")`; the server enforces regardless.
6. Errors from mutations: `await attempt(() => call(...), "Saved")` shows a toast. Page-load errors bubble to the shell's `<Errored>`.

## Data pattern (see `src/features/orders/ui/OrdersList.tsx`)
```tsx
const [status, setStatus] = createSignal("");
// Async memo: re-runs when a signal it reads changes. Read it inside <Loading>.
const data = createMemo(() => call(http.GET("/api/orders", { params: { query: { status: status() || undefined } } })));
<Loading fallback={<div class="muted">Loading…</div>}>
  <div class={{ stale: isPending(() => data()) }}> ...data().orders... </div>
</Loading>
// after a mutation, in an event handler:
await attempt(() => call(http.POST("/api/orders/{id}/finalize", { params: { path: { id } } })), "Finalised");
refresh(data);
```
- Params for the route: `useParams<{ id: string }>()` returns reactive params; build the memo from `params.id`.
- Writes to signals only happen in event handlers or `onSettled`, never in component bodies or memos.
- Polling: `onSettled(() => { const t = setInterval(() => refresh(data), 15000); return () => clearInterval(t); })`.
- Modals: `<Show when={open()}><Modal title=".." onClose={() => setOpen(false)} footer={<button class="primary" ...>Save</button>}>..</Modal></Show>`. Imperative confirmation: `await confirmDialog(title, message, label, danger)`.
- Forms: keep a draft signal per field (or a `createStore`), submit with a handler; no uncontrolled DOM reads except via `e.currentTarget` in the handler.
- Navigation: plain `<a href="/orders/123">` (the router intercepts) or `useNavigate()`.
