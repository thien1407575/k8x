# CS-42 — Hotfix: `vite dev` fails on App.tsx

## Problem
Under `vite dev`, `@vitejs/plugin-react` (Babel) rejects `ui/src/App.tsx`
("Did not expect a type annotation here"). The `onPortQuickForward` async arrow,
with parameter and return annotations, sat inside a `?:` expression. Production
`vite build` (esbuild) accepts it, so CI never caught it.

## Change
- `App.tsx`: move the body to a named `const quickForwardPort`; the ternary now
  holds a plain arrow that delegates to it. No behaviour change.
- Grep of `ui/src` for `? async (` (multiline): no other hit.
- Guard `ui/src/devParse.guard.test.ts`: parses every `.tsx` under `ui/src` with
  Babel's parser (jsx + typescript plugins, as plugin-react does). Includes a
  self-check that the known-bad pattern is rejected.
- `@babel/parser` is transitive only; under pnpm it is not resolvable from
  `ui/`. The test resolves it via `@vitejs/plugin-react` -> `@babel/core` ->
  `@babel/parser`. No new dependency.

## Out of scope
No UI/UX change, no design gate.
