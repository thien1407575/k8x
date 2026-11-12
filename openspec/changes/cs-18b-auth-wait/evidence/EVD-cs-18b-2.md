# EVD-cs-18b-2 — Rust timeout -> Disconnected + Reconnect; message leaks nothing (screenshot)

MANUAL CHECK NEEDED (requires a display + kind; 120 s wait or an uncommitted debug build with a short timeout).

Automated coverage (green): `crates/k8x-kube/tests/auth_wait.rs` (`hanging_plugin_times_out_with_actionable_auth_error`, `failing_plugin_error_names_plugin_and_exit_code_but_never_argv_env_or_output`, `missing_plugin_binary_is_actionable`) assert the static messages and that argv/env/stdout/stderr/token markers never appear; `App.authwait.test.tsx` covers the Disconnected + Reconnect path.

Capture steps: same setup as EVD-cs-18b-1; let the connect run the full 120 s (or build a throwaway debug binary with a shorter `DEFAULT_CONNECT_TIMEOUT`, never committed).
Expect banner `Disconnected — <ctx>` + Reconnect, error frame text `timed out after 120s waiting for credentials from exec plugin ...` with no plugin argv/env. Screenshot.
