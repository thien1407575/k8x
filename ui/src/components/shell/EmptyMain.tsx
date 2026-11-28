/**
 * CS-52 (D6) — main-area empty state while no cluster is bound.
 *
 * Three branches: contexts still loading (status line, no CTA), contexts
 * available (choose one in the titlebar picker) and no contexts at all
 * (reload). Pure view: the CTAs reuse existing App callbacks and never
 * connect anything by themselves.
 */
export type EmptyMainProps = {
  /** Number of known kubeconfig contexts; null = still loading. */
  contextCount: number | null;
  /** App: focus the titlebar context picker. */
  onChooseContext: () => void;
  /** App: list contexts again. */
  onReload: () => void;
  /** CS-36 36-3: first run ⇒ App opens Settings › Kubeconfig sources; absent ⇒ no CTA. */
  onAddKubeconfig?: () => void;
};

const CTA_CLASS =
  "mt-2 h-7 rounded border border-border bg-panel px-3 text-sm text-fg hover:text-accent focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent";

const PRIMARY_CTA_CLASS =
  "mt-2 h-7 rounded border border-accent bg-accent/20 px-3 text-sm text-fg hover:bg-accent/30 focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent";

export default function EmptyMain({ contextCount, onChooseContext, onReload, onAddKubeconfig }: EmptyMainProps) {
  if (contextCount === null) {
    return (
      <div className="flex flex-1 flex-col items-center justify-center p-8 text-center">
        <p role="status" className="text-sm text-muted">
          Loading contexts…
        </p>
      </div>
    );
  }
  const none = contextCount === 0;
  return (
    <div className="flex flex-1 flex-col items-center justify-center gap-2 p-8 text-center">
      <h1 className="text-lg font-semibold">
        {none ? "No Kubernetes contexts found" : "Connect to a cluster"}
      </h1>
      <p className="max-w-md text-sm text-muted">
        {none
          ? onAddKubeconfig !== undefined
            ? "Add a kubeconfig file or folder. k8x reads it and never changes it. Or set KUBECONFIG and restart k8x."
            : "Add a kubeconfig file at the default location (~/.kube/config), then reload. To use KUBECONFIG instead, set it and restart k8x."
          : "Pick a kubeconfig context to see its pods."}
      </p>
      <div className="flex flex-wrap items-center justify-center gap-2">
        {none && onAddKubeconfig !== undefined && (
          <button type="button" className={PRIMARY_CTA_CLASS} onClick={onAddKubeconfig}>
            Add kubeconfig
          </button>
        )}
        <button type="button" className={CTA_CLASS} onClick={none ? onReload : onChooseContext}>
          {none ? "Reload contexts" : "Choose a context"}
        </button>
      </div>
    </div>
  );
}
