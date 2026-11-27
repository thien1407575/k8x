/**
 * CS-23-4 — per-window cluster banner: the context this window is bound to,
 * or "No cluster". Text only (never markup), truncated with a `title`; the
 * accent comes from tokens (no hex). Never shows a target before the connect
 * succeeded (the caller passes the bound id only).
 *
 * CS-27 (R-27-b): the titlebar shows the cluster ONCE — here, never as a
 * breadcrumb crumb. While a cluster is bound AND `onChange` is set the banner
 * is a native button (`Change cluster: <name>`, UXR-27 "editable at every
 * level"); "No cluster" is always plain text.
 */
type ClusterBannerProps = {
  /** Bound context id (`pinned?.id`), or null while unbound / connecting. */
  cluster: string | null;
  /** Token class for the accent (e.g. `text-prod`); optional. */
  accentClass?: string;
  /** CS-27 (R-27-b): when set AND a cluster is bound, the banner is a native
   *  button (`aria-label` `Change cluster: <name>`) that calls this. */
  onChange?: () => void;
};

export default function ClusterBanner({ cluster, accentClass, onChange }: ClusterBannerProps) {
  // CS-52 (D6): unbound renders nothing; the titlebar status pill is the single
  // "No cluster" statement.
  if (cluster === null) return null;
  const text = cluster;
  const accent = accentClass ?? "text-accent";
  if (onChange !== undefined) {
    return (
      <button
        type="button"
        data-testid="cluster-banner"
        aria-label={`Change cluster: ${text}`}
        title={text}
        onClick={onChange}
        className={`max-w-[16rem] shrink-0 cursor-pointer truncate rounded px-1 py-0.5 text-xs font-semibold transition-colors hover:bg-panel2 focus-visible:bg-panel2 ${accent}`}
      >
        {text}
      </button>
    );
  }
  return (
    <span
      data-testid="cluster-banner"
      title={text}
      className={`max-w-[16rem] shrink-0 truncate text-xs font-semibold ${accent}`}
    >
      {text}
    </span>
  );
}
