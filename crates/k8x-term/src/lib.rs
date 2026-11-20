//! `k8x-term` — local interactive terminal sessions (CS-10a, Zone B).
//!
//! A [`session::SessionManager`] spawns the user's shell in a pseudo terminal
//! (`portable-pty`, ADR 007) with `KUBECONFIG=<overlay><sep><user list>` set
//! ONLY on the pty command (DECISIONS #35). The overlay is credential-free and
//! is written/removed by `k8x_kube::kubeconfig::overlay` (Zone A). The pin is
//! best-effort: [`pin::PinMonitor`] reports loss so the UI can show it.
//!
//! Frozen interface: `openspec/changes/cs-10a-local-shell/design.md` §3.2.
//! Security: terminal output and overlay content are never logged; the
//! webview never chooses the program, argv, env, cluster or kubeconfig path.

pub mod detector;
pub mod integration;
pub mod kubeconfig_load;
pub mod osc;
pub mod pin;
pub mod pod_exec;
pub mod session;
pub mod shell;
pub mod utf8;
pub mod wire;
