//! `k8x-core` — domain types shared by every k8x crate.
//!
//! Invariants (PLAN §5.1, ARCHITECTURE §1 R7):
//! - no dependency on Tauri/UI/IO layers;
//! - no `unwrap`/`expect`/`panic!` in production paths;
//! - error taxonomy lives here so every crate reports actionable errors (PRINCIPLES D7).

pub mod credit;
pub mod echo;
pub mod error;
pub mod id;
pub mod layout;
pub mod pending;
pub mod redact;
pub mod risk;
pub mod subscription;
pub mod window;

pub use credit::CreditWindow;
pub use error::{K8sErrorCode, K8xError};
pub use id::{ClusterId, Gvr, ResourceId};
pub use pending::{ConnectTicket, PendingConnects};
pub use risk::Risk;
pub use subscription::SubscriptionRegistry;
pub use window::{WindowError, WindowManager};
