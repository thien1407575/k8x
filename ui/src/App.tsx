/**
 * P0 scaffold shell — proves the Tauri ↔ React wiring, design tokens and
 * layout skeleton. Replaced by the real workbench in CS-03/CS-04
 * (contexts list → pods table + watch), following docs/vi/design/k8x-ui-demo.html.
 */

const PLANNED = [
  "CS-01 · kubeconfig load + `k8x contexts`",
  "CS-02 · connect + list/watch pods",
  "CS-03 · IPC: contexts list in this window (tauri-specta bindings)",
  "CS-04 · pods table + live watch + logs",
] as const;

export default function App() {
  return (
    <div className="flex h-full flex-col bg-bg text-fg">
      {/* Titlebar — cluster banner slot (PRINCIPLES D4) */}
      <header
        data-testid="titlebar"
        className="flex items-center gap-3 border-b border-border bg-bg2 px-3 py-2"
      >
        <span data-testid="titlebar-logo" className="font-bold tracking-wide">
          k8<span className="text-accent">x</span>
        </span>
        <span className="rounded-full border border-border2 bg-panel2 px-3 py-0.5 text-xs text-muted">
          no cluster connected
        </span>
        <span className="ml-auto text-xs text-faint">P0 scaffold · Apache-2.0</span>
      </header>

      <div className="flex min-h-0 flex-1">
        {/* Sidebar placeholder — nav lands with CS-03 */}
        <nav className="w-48 border-r border-border bg-bg2 p-2 text-xs text-faint">
          <p className="mb-2 uppercase tracking-wider">Navigate</p>
          <p>· Overview</p>
          <p>· Workloads</p>
          <p>· Terminal ⇄ UI</p>
          <p>· AI Assistant</p>
          <p>· Settings</p>
        </nav>

        <main className="flex flex-1 flex-col items-center justify-center gap-4 p-8">
          <h1 className="text-xl font-semibold">
            Workbench chưa khởi động — đây là scaffold P0
          </h1>
          <p className="max-w-md text-center text-sm text-muted">
            Rust core + Tauri shell + React UI đã nối thông. Các lát dọc tiếp theo
            (OpenSpec changes):
          </p>
          <ul className="mono flex flex-col gap-1 text-xs text-muted">
            {PLANNED.map((item) => (
              <li key={item} className="rounded border border-border bg-panel px-3 py-1.5">
                {item}
              </li>
            ))}
          </ul>
        </main>
      </div>

      {/* Statusbar */}
      <footer className="flex items-center gap-3 border-t border-border bg-bg2 px-3 py-1 text-[11px] text-muted">
        <span className="text-ok">● core ready</span>
        <span className="text-border2">|</span>
        <span>watchers 0</span>
        <span className="ml-auto">docs/vi/PLAN.md · ADR-001…010</span>
      </footer>
    </div>
  );
}
