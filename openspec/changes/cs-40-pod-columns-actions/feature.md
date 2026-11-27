# CS-40 — Feature: pod columns and pod row actions

## 1. Problem

In the pods list an operator cannot see which ports a pod exposes, CPU/MEM vanish until metrics-server has answered once, and getting to logs, a shell or a port-forward means opening the Inspector first. Freelens shows ports, always lists CPU/MEM, and offers Logs / Shell / Port forward from the row.

## 2. What the user gets

1. **Ports column.** `8080, 9090` next to MEM. Hover shows `http:8080/TCP` per line. Click the header to sort by first port. Typing a port number or port name in the filter bar finds the pod.
2. **CPU / MEM always there.** Short headers `CPU` / `MEM`. Without metrics-server the cells show `—`, the header tooltip says "Requires metrics-server", and the existing notice explains how to fix it. When metrics arrive the same columns fill in; the table does not jump.
3. **Show / hide.** Columns › Ports, CPU, MEM, Logs (and the old ones) toggle from the Columns menu of the pods tab. Nothing is hidden by default: Node and IP stay visible.
4. **Logs column.** One icon per row: logs of the default container.
5. **Row menu (⋮).**
   - **Logs ▸** per container (status dot, `(default)`), or a direct item for a single-container pod.
   - **Shell ▸** running containers only; on a safe cluster it is visibly disabled with the reason.
   - **Port forward ▸** declared TCP ports (one click forwards to a free local port) and `Forward…` for the dialog; hidden when the pod declares no TCP port; allowed on a safe cluster.
   - **Open**, **Copy name**, **Delete** (typed `delete` confirmation, unchanged).
   - Fully keyboard-operable: ArrowRight/Enter opens a submenu, ArrowLeft/Esc closes it.

## 3. Not in this change

Attach, Evict, Drain, Job/CronJob actions; Warning, Containers, QoS, Controlled-by columns; opening a browser after a forward; persisting or restarting forwards; a Nodes-table header rename; a shell choice (`/bin/sh` vs `bash`) from the menu (still in the Inspector); an RBAC pre-check for shell.

## 4. Success criteria

- A pod with `http 8080` shows `8080` in the table and the quick-forward works in two clicks (⋮ › Port forward › 8080/TCP).
- On a cluster without metrics-server the CPU/MEM columns are listed in Columns and render `—` with the tooltip.
- On a safe cluster Shell is disabled with a reason; Logs and Port forward work.
- The frozen CS-05…CS-35 pods table and row menu tests stay green, apart from the listed integrity-acks.

## 5. Risks

- Reversing CS-17 Q7 (columns before metrics) — decided, replaces ~6 assertions (design §6 I-3).
- `PodRow` wire grows (ports + containers); bounded by caps (design §2).
- Depends on CS-38 (icons) and CS-39 (quick-forward helper) landing first; rebase points in design §1.
