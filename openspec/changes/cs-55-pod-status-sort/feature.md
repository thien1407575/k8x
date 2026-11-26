# CS-55 — Feature: sort pods by Status

## 1. Problem

In a pod list of a few hundred rows the broken pods are scattered. The Status header cannot be clicked, so the operator has to filter or scan by eye. Every other table kind can already sort by status.

## 2. What the user gets

1. **Click `Status`** in the Pods table header: broken pods first (Error, CrashLoopBackOff, ImagePullBackOff), then Pending / ContainerCreating / Init, then Running and Succeeded, then unknown words.
2. **Click again**: reversed (healthy first). **Click a third time**: back to the default order.
3. Inside the same severity, pods are ordered by status text, then by namespace and name, so the list does not jump on refresh.
4. Only one sort at a time: clicking CPU, MEM, Ports, Name or another header takes over, like today.
5. The filter bar never shows a `--sort-by` for it and "Copy as kubectl" is unchanged (kubectl cannot sort by status).

## 2b. Status quick-filter chips (amendment 2026-11-26)

Maintainer: "ngoài ra tao muốn trong filter có thể lọc theo trạng thái pod được, với 4 tag gợi ý cơ bản người dùng có thể chọn luôn không cần gõ".

1. **Four chips** under the filter input: `Running`, `Pending`, `Failing`, `Completed`, each with a count of the pods in that group.
2. **One click** turns a chip on (pressed look) or off. No typing, no syntax to remember.
3. **Groups, not single words**: Pending covers Pending, ContainerCreating, PodInitializing and Init:*; Failing covers every error state (CrashLoopBackOff, ImagePullBackOff, OOMKilled, Error, Failed, Evicted, ...); Completed covers Succeeded and Completed; Running is Running.
4. **Several chips = OR** (Failing + Pending shows both groups). **Chips + typed filter + namespace = AND** (chips narrow what the typed filter already left).
5. **Esc** in the filter bar clears the typed filter and the chips. The chips stay on while the filter is refreshed, reconnected or changed for the same cluster/namespace view.
6. Local only: the chips filter the rows already loaded; they do not change what is watched and are not part of "Copy as kubectl" (kubectl has no `status` field selector for these groups).
7. Pods in `Terminating` or `Unknown` are in no chip; they show when no chip is on (and via typed `status:Terminating`).

## 3. Not in this change

Ready (n/m) sort (OQ-1), a `--sort-by=.status.phase` (rejected on purpose), persisting the sort, saving the chips in the tab route (OQ-4), chips for other kinds.

## 4. Success criteria

- A table with Running, Pending, CrashLoopBackOff and Completed pods shows them in that severity order after one click: CrashLoopBackOff, Pending, Running, Completed.
- `aria-sort` on `Status` is `none`, `ascending`, `descending` in turn.
- One click on Failing leaves only the error-state pods; Failing + Pending shows both groups; Esc brings everything back.
- Every existing Pods table, filter and kubectl test stays green, including the typed `status:X` tests.

## 5. Risks

Low. `App.tsx` and `PodsTable.tsx` are hot files; the sort is opt-in by prop and copies the Ports pattern line by line. The chips live in two new files plus a few `App.tsx` lines placed next to the existing local filter. The main product risk is the grouping (a status word missing from every chip is hidden while a chip is on); design §2.4 lists the deliberate gaps (OQ-6, OQ-7, OQ-8).
