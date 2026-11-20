# Spec delta — cs-h3-findings

Only behaviour that changes. Ids refer to `design.md` section 1.

## ADDED / MODIFIED requirements

### Terminal integration (CS-30, `k8x-term`)
- **R-H3-1 (H3-1)** The trusted-mark nonce is compared in constant time with respect to its content; a wrong or truncated nonce is dropped exactly as before.
- **R-H3-2 (H3-2)** In the PowerShell pointer every one of `'` U+2018 U+2019 U+201A U+201B inside the script path is doubled; a pointer >= 1024 bytes still fails closed.
- **R-H3-3 (H3-3, H3-4)** Integration is disabled (plain session, `UserArgsConflict`) when: fish gets a single-dash cluster containing `c` or `C`;
  bash or zsh gets an argument that does not start with `-` or `+` (script operand). Existing `-c`, `-l`, `--rcfile`, `--init-file` rules are unchanged.
- **R-H3-4 (H3-5)** For bash and zsh `.zshrc` the per-session script deletes itself immediately after reading the nonce into a shell variable, before the
  user's rc is sourced. Every written file still deletes itself.
- **R-H3-5 (H3-6, H3-7)** On Unix the script base directory must be owned by the user creating the session dirs (else integration unavailable, static error).
  zsh login shells source the user's `.zprofile` through a private, nonce-free, self-deleting `.zprofile`; `ZDOTDIR` is still restored only by `.zshrc`.

### Layout (CS-31 UI)
- **R-H3-6 (H3-11)** A pending debounced layout save for the bound cluster is sent and **settled before** `connect()` is invoked for a (re)connect in the same window
  (and before any future disconnect). A rejected save shows the `saveFailed` toast and never blocks the connect. The flush never runs after the binding changed.
- **R-H3-7 (H3-12, H3-13)** A rejected `layoutGet` shows the static `loadFailed` toast with a Reload layout button; the window saves nothing until a load succeeds.
  After a rejected `layoutSave` the baseline returns to its previous value so the next change schedules a save.
- **R-H3-8 (H3-14)** `mergeRestoredLayout` never keeps an unpinned, session-less activity equal (zone, kind, clusterId, namespace, target) to a restored one.
- **R-H3-8b (H3-9, H3-10, H3-15)** Terminal name links exist only for pod listings (`resource` in `po|pod|pods`) and are cleared by a later `detected` event or non-linkable
  `commandFinished`. `ui/src/App.tsx` contains no NUL byte.

### Agent surfaces (CS-19/20, ON HOLD — recorded now, enforced when resumed)
- **R-H3-9 (H3-8)** Raw terminal `Output` bytes and scrollback MUST NOT be exposed to agent tools, ACP, MCP resources or logs; only the typed, charset-validated
  `DetectedIntent` fields and display label may leave the terminal boundary (CS-30 D9).

## Unchanged (explicit)
No IPC command, event, capability, setting or wire type changes; `layout_save` still takes no cluster argument.
