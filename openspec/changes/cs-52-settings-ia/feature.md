# CS-52 — Feature: Settings that can be navigated, and a useful empty state

## For the user
- **Settings** opens as a two-pane dialog. The left list jumps to Appearance, Safety, Inspector, Table, (Terminal on Windows), Window, (Clusters). The search box narrows the pane to matching settings and highlights the match; Esc clears the search first, then closes.
- Every row lines up: label and hint on the left, the control in one column, "Modified" + reset at the right edge. On/off settings look like switches. The stray dot next to the Tab colour inputs is gone.
- **Opening a window with no cluster** shows one status ("No cluster", top bar) and one clear next step in the main area: *Choose a context* (focuses the picker) or, when kubeconfig has no contexts, *Reload contexts*. While contexts are still loading it says so instead of showing a wrong empty state.

## What does not change
- No setting is added, renamed or re-defaulted; stored settings keep working.
- Agents still cannot switch cluster or context (#34); the CTA only moves focus to the picker.
- Safe-cluster behaviour (#55) is untouched.

## Success check
- Ctrl+, → type "density" → only Table density shows, with "density" highlighted.
- New window, no cluster → "No cluster" is on screen once; the button focuses the context picker.
