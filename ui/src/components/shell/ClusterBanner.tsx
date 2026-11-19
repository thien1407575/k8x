/**
 * CS-23-4 — per-window cluster banner: the context this window is bound to,
 * or "No cluster". Text only (never markup), truncated with a `title`; the
 * accent comes from tokens (no hex). Never shows a target before the connect
 * succeeded (the caller passes the bound id only).
 */
type ClusterBannerProps = {
  /** Bound context id (`pinned?.id`), or null while unbound / connecting. */
  cluster: string | null;
  /** Token class for the accent (e.g. `text-prod`); optional. */
  accentClass?: string;
  /** CS-27 (R-27-b): when set AND a cluster is bound, the banner is a native
   *  button (`aria-label` `Change cluster: <name>`) that calls this. STUB: not wired yet. */
  onChange?: () => void;
};

export default function ClusterBanner({ cluster, accentClass }: ClusterBannerProps) {
  const text = cluster ?? "No cluster";
  return (
    <span
      data-testid="cluster-banner"
      title={text}
      className={`max-w-[16rem] shrink-0 truncate text-xs font-semibold ${
        cluster === null ? "text-muted" : (accentClass ?? "text-accent")
      }`}
    >
      {text}
    </span>
  );
}
