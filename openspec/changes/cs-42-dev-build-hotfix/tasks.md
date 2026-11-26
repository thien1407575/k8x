# Tasks — CS-42 (Zone C, one slice)

Allowed files:
- `ui/src/App.tsx`
- `ui/src/devParse.guard.test.ts` (new)
- `openspec/changes/cs-42-dev-build-hotfix/*`

- [x] 1. Restructure `onPortQuickForward` (named const, no behaviour change).
- [x] 2. Grep `ui/src` for annotated async arrows inside `?:`; none other found.
- [x] 3. Add Babel-parse guard test.
- [x] 4. Verify (needs `pnpm install --frozen-lockfile` in `ui/`):
  `pnpm vitest run src/devParse.guard.test.ts src/App.inspectorPortForward.test.tsx`,
  then `just ui-check`. If any other `.tsx` fails the guard, fix it the same way.
