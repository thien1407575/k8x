# cs-10a — Security review, Zone A overlay (security-reviewer subagent, 2026-11-14)

- **Round 1** (`b3fe2fd`): CHANGES REQUIRED.
  - MEDIUM: ancestor directories were not verified, and `XDG_RUNTIME_DIR` was trusted blindly. On a shared root this allowed an overlay swap with `users[].exec`, which is code execution as the user.
  - LOW: the sweep ran on an unverified base; a race between creating and locking the lock file; the read-back checked the path and then opened it (check-then-open).
- **Round 2** (`b6b2427` + `4ca68c7`): **APPROVE**, with two conditions:
  1. Linux and macOS CI must pass for every `cfg(unix)` path and test listed in tasks.md 2b. That code has never been compiled on the Windows dev machine.
  2. Zone B must meet Z1–Z7 below.

**Accepted residual risks** (design.md §3.1.1):
- Windows relies on the inherited `%LOCALAPPDATA%` ACL.
- A FIFO swapped in can still block `open()`; Z4 covers this.
- The probe dotfile can be left in `$HOME` if the app crashes at that moment.
- A group-writable home makes opening fail closed.
- The owner check is simulated in tests only through mode bits.

**Follow-ups:**
- Make the Windows ACL test locale-independent (SID based).
- Detect a shell rc file that overrides `KUBECONFIG` (MUST 8 false negative), or at least document it.

## MUST for Zone B (enforced in the Zone B review)
- **Z1:** The base comes only from `secure_overlay_base(&OverlayDirEnv::from_process(), true)`, and the same path is used for both `sweep_dead_instances` and `OverlayStore::open`.
  - Never do I/O through `overlay_base_dir()`.
  - `Ok(None)` is an error.
  - Any `Err` refuses to open the terminal. Never fall back to `/tmp` or the temp dir.
- **Z2:** Sweep once per process, then `open`. Keep the `OverlayStore` (which holds the lock) in `AppState` for the life of the process.
- **Z3:** Call `OverlayFile::remove` only after the child process has exited.
- **Z4:** Run `read_overlay_pin` off the async runtime with a timeout; a timeout counts as `Unreadable` (pin lost). Single-flight per session, so a blocked FIFO never piles up reads.
- **Z5:** Set `KUBECONFIG` only on the `CommandBuilder`, using `kubeconfig_env_value(overlay, std::env::var_os("KUBECONFIG"), default_kubeconfig_path(), KUBECONFIG_SEPARATOR)`. Never call `set_var`.
- **Z6:** `K8xError::Config` contains paths: log it at `debug` at most, and never send it to audit, MCP or agents.
- **Z7:** A `PinStatus` built from read-back never becomes app or window state, and never changes the agent pin (#29, #34).
