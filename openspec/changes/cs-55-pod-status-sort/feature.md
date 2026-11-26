# CS-55 — Feature: sort pods by Status

## 1. Problem

In a pod list of a few hundred rows the broken pods are scattered. The Status header cannot be clicked, so the operator has to filter or scan by eye. Every other table kind can already sort by status.

## 2. What the user gets

1. **Click `Status`** in the Pods table header: broken pods first (Error, CrashLoopBackOff, ImagePullBackOff), then Pending / ContainerCreating / Init, then Running and Succeeded, then unknown words.
2. **Click again**: reversed (healthy first). **Click a third time**: back to the default order.
3. Inside the same severity, pods are ordered by status text, then by namespace and name, so the list does not jump on refresh.
4. Only one sort at a time: clicking CPU, MEM, Ports, Name or another header takes over, like today.
5. The filter bar never shows a `--sort-by` for it and "Copy as kubectl" is unchanged (kubectl cannot sort by status).

## 3. Not in this change

Ready (n/m) sort (OQ-1), a `--sort-by=.status.phase` (rejected on purpose), persisting the sort.

## 4. Success criteria

- A table with Running, Pending, CrashLoopBackOff and Completed pods shows them in that severity order after one click: CrashLoopBackOff, Pending, Running, Completed.
- `aria-sort` on `Status` is `none`, `ascending`, `descending` in turn.
- Every existing Pods table, filter and kubectl test stays green.

## 5. Risks

Low. `App.tsx` and `PodsTable.tsx` are hot files; the change is opt-in by prop and copies the Ports pattern line by line.
