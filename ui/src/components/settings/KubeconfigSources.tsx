/**
 * Settings > Kubeconfig sources (CS-36 slice 36-3, Zone C). Pure view: the
 * App owns every IPC call (through `lib/api.ts`) and passes the view and the
 * commands in. Copy and states: `openspec/changes/cs-36-kubeconfig-import/
 * ui-ux.md` §2, §4, §6, §7, §8; helpers: `lib/kubeconfig/sources.ts`.
 *
 * Rules: every string from the backend is rendered as a text node (paths,
 * program details and error messages are data); no `dangerouslySetInnerHTML`;
 * Trust is enabled only after the program detail for the shown digest was
 * loaded (`trustEnabled`).
 */
import { useEffect, useId, useRef, useState, type KeyboardEvent } from "react";
import type { KubeconfigSourcesView, ProgramDetails } from "../../lib/api";
import {
  FOLDER_MAX_FILES,
  MAX_EXTRA_SOURCES,
  PROGRAM_DETAILS_BUTTON,
  PROGRAM_DETAILS_EMPTY,
  PROGRAM_DETAILS_TRUNCATED,
  TRUST_NEEDS_DETAILS,
  baseName,
  checkSourcePath,
  programLine,
  programWarning,
  revokeAnnouncement,
  revokeKey,
  shadowedHeadline,
  shadowedLine,
  sourceHealth,
  sourceLabels,
  statusCopy,
  terminalNote,
  trustBlock,
  trustConfirmCopy,
  trustEnabled,
  unavailableCopy,
  type SourceKind,
  type UnavailableReason,
} from "../../lib/kubeconfig/sources";
import Icon from "../icons/Icon";

type Report = KubeconfigSourcesView["reports"][number];
type FileRep = Report["files"][number];

export type KubeconfigSourcesProps = {
  /** `null` while the first load runs or when it failed. */
  view: KubeconfigSourcesView | null;
  loading: boolean;
  loadFailed: boolean;
  onReload: () => void;
  /** Each command resolves with the new view (App stores it) or rejects with an `IpcError`. */
  onAdd: (kind: SourceKind, path: string) => Promise<KubeconfigSourcesView>;
  onRemove: (kind: SourceKind, path: string) => Promise<KubeconfigSourcesView>;
  onTrust: (path: string, digest: string) => Promise<KubeconfigSourcesView>;
  onUntrust: (trustKey: string) => Promise<{ view: KubeconfigSourcesView; removed: boolean }>;
  onProgramDetail: (path: string, digest: string) => Promise<ProgramDetails>;
  /** Settings store is read-only: every control is disabled with this reason. */
  readOnly?: boolean;
  readOnlyId?: string;
};

const BUTTON =
  "h-7 rounded border border-border px-2 text-xs text-fg outline-none hover:border-border2 focus-visible:ring-1 focus-visible:ring-accent disabled:cursor-not-allowed disabled:opacity-50";
const PRIMARY =
  "h-7 rounded border border-accent bg-accent/20 px-3 text-xs text-fg outline-none hover:bg-accent/30 focus-visible:ring-1 focus-visible:ring-accent disabled:cursor-not-allowed disabled:opacity-50";
const INPUT =
  "h-7 min-w-0 flex-1 rounded border border-border bg-bg px-2 text-sm text-fg outline-none hover:border-border2 focus-visible:ring-1 focus-visible:ring-accent disabled:cursor-not-allowed disabled:opacity-50";

const PASTE_REASON = "Paste import arrives in the next update";
const MAX_LISTED_FILES = 5;

/** The IpcError message is a static sentence chosen by Rust; anything else gets a neutral line. */
function errorText(err: unknown): string {
  if (typeof err === "object" && err !== null && "message" in err) {
    const message = (err as { message: unknown }).message;
    if (typeof message === "string" && message !== "") return message;
  }
  return "Something went wrong. Try again.";
}

const plural = (n: number, word: string): string => `${n} ${word}${n === 1 ? "" : "s"}`;

function CheckIcon() {
  return (
    <svg aria-hidden="true" viewBox="0 0 16 16" width="14" height="14" className="shrink-0 text-ok" fill="none" stroke="currentColor" strokeWidth="2">
      <path d="M3 8.5l3 3 7-7" />
    </svg>
  );
}

function contextCount(files: readonly FileRep[]): number {
  return files.filter((f) => f.status === "ok").reduce((n, f) => n + f.contexts, 0);
}

type TrustBlockViewProps = {
  file: FileRep;
  detail: ProgramDetails | null;
  error: string | null;
  readOnly: boolean;
  readOnlyId?: string;
  onShowDetails: () => void;
  onTrust: () => void;
  onRevoke: () => void;
};

function TrustBlockView({ file, detail, error, readOnly, readOnlyId, onShowDetails, onTrust, onRevoke }: TrustBlockViewProps) {
  const block = trustBlock(file);
  const [confirming, setConfirming] = useState(false);
  const cancelRef = useRef<HTMLButtonElement | null>(null);
  const openRef = useRef<HTMLButtonElement | null>(null);
  const hintId = useId();
  useEffect(() => {
    if (confirming) cancelRef.current?.focus();
  }, [confirming]);
  if (block === null) return null;

  if (block.state === "trusted") {
    const key = revokeKey(file);
    return (
      <div data-testid={`kubeconfig-trust-${file.path}`} className="mt-1 flex flex-col gap-1 text-xs">
        <p className="flex items-center gap-1.5 text-ok">
          <CheckIcon />
          <span>Trusted. Trust ends if the file changes.</span>
        </p>
        <div>
          <button
            type="button"
            className={BUTTON}
            disabled={readOnly || key === null}
            aria-describedby={readOnly ? readOnlyId : undefined}
            onClick={onRevoke}
          >
            Revoke trust
          </button>
        </div>
        {error !== null && (
          <p role="alert" className="text-err">
            {error}
          </p>
        )}
      </div>
    );
  }

  const runsProgram = file.programs.length > 0 || file.runsPrograms.length > 0;
  const shownDetail = detail !== null && detail.digest === file.digest ? detail : null;
  const enabled = trustEnabled(file, shownDetail?.digest ?? null);
  const describedBy = [enabled ? undefined : hintId, readOnly ? readOnlyId : undefined].filter(Boolean).join(" ") || undefined;
  return (
    <div data-testid={`kubeconfig-trust-${file.path}`} className="mt-1 flex flex-col gap-1.5 rounded border border-warn/40 bg-warn/10 px-3 py-2 text-xs">
      <p className="flex items-start gap-1.5 text-warn">
        <Icon name="warning" className="shrink-0" />
        <span>{runsProgram ? "This file can run a program on your computer" : "This file turns off TLS checks or uses a proxy"}</span>
      </p>
      {file.programs.map((p, i) => {
        const warning = programWarning(p);
        return (
          <div key={`${p.name}-${i}`} className="flex flex-col gap-0.5">
            <p className="text-fg">{programLine(p)}</p>
            {warning !== null && (
              <p className="flex items-start gap-1.5 text-warn">
                <Icon name="warning" className="shrink-0" />
                <span>{warning}</span>
              </p>
            )}
          </div>
        );
      })}
      {block.flags.length > 0 && <p className="text-fg">{block.flags.join(" · ")}</p>}
      <p className="text-muted">Trust it to enable its contexts.</p>
      {shownDetail === null ? (
        <div>
          <button type="button" className={BUTTON} onClick={onShowDetails}>
            {PROGRAM_DETAILS_BUTTON}
          </button>
        </div>
      ) : (
        <div
          data-testid="kubeconfig-program-detail"
          className="mono flex flex-col gap-1 whitespace-pre-wrap rounded border border-border bg-bg2 px-2 py-1.5 [overflow-wrap:anywhere]"
        >
          {shownDetail.programs.length === 0 ? (
            <p>{PROGRAM_DETAILS_EMPTY}</p>
          ) : (
            shownDetail.programs.map((p, i) => (
              <div key={`${p.path}-${i}`}>
                <div>{p.path}</div>
                {p.args.map((a, j) => (
                  <div key={j}>{a}</div>
                ))}
              </div>
            ))
          )}
          {(shownDetail.truncated || shownDetail.programs.some((p) => p.truncated)) && (
            <p className="font-sans text-muted">{PROGRAM_DETAILS_TRUNCATED}</p>
          )}
        </div>
      )}
      {confirming ? (
        <div
          className="flex flex-col gap-1.5"
          onKeyDown={(event: KeyboardEvent<HTMLDivElement>) => {
            if (event.key === "Escape") {
              // Cancel first; the dialog must stay open (ui-ux §2.4).
              event.preventDefault();
              event.stopPropagation();
              setConfirming(false);
              openRef.current?.focus();
            }
          }}
        >
          <p className="text-fg">{trustConfirmCopy(block.programs)}</p>
          <div className="flex gap-2">
            <button
              type="button"
              className={PRIMARY}
              onClick={() => {
                setConfirming(false);
                onTrust();
              }}
            >
              Trust file
            </button>
            <button ref={cancelRef} type="button" className={BUTTON} onClick={() => setConfirming(false)}>
              Cancel
            </button>
          </div>
        </div>
      ) : (
        <div className="flex flex-col gap-1">
          <div>
            <button
              ref={openRef}
              type="button"
              className={BUTTON}
              disabled={readOnly || !enabled}
              aria-describedby={describedBy}
              onClick={() => setConfirming(true)}
            >
              Trust this file…
            </button>
          </div>
          {!enabled && (
            <p id={hintId} className="text-faint">
              {TRUST_NEEDS_DETAILS}
            </p>
          )}
        </div>
      )}
      {error !== null && (
        <p role="alert" className="text-err">
          {error}
        </p>
      )}
    </div>
  );
}

export default function KubeconfigSources(props: KubeconfigSourcesProps) {
  const { view, loading, loadFailed, onReload, onAdd, onRemove, onTrust, onUntrust, onProgramDetail, readOnly = false, readOnlyId } = props;
  const headingId = useId();
  const pathId = useId();
  const reasonId = useId();
  const pasteId = useId();
  const kindName = useId();
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [kind, setKind] = useState<SourceKind>("file");
  const [text, setText] = useState("");
  const [addError, setAddError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [announce, setAnnounce] = useState("");
  const [details, setDetails] = useState<Record<string, ProgramDetails>>({});
  const [blockErrors, setBlockErrors] = useState<Record<string, string>>({});
  const [adding, setAdding] = useState(false);
  const wasLoading = useRef(false);

  const check = checkSourcePath(text);
  const extra = (view?.reports ?? []).filter((r) => r.origin === "extra");

  // "Reloaded. N sources, M need attention." once a load that had content finishes.
  useEffect(() => {
    if (wasLoading.current && !loading && view !== null) {
      const ex = view.reports.filter((r) => r.origin === "extra");
      const bad = ex.filter((r) => sourceHealth(r) === "unavailable").length;
      setAnnounce(`Reloaded. ${plural(ex.length, "source")}, ${bad} need attention.`);
    }
    wasLoading.current = loading;
  }, [loading, view]);

  function labelsOf(v: KubeconfigSourcesView): Map<string, string> {
    return sourceLabels(v.reports.flatMap((r) => [r.path, ...r.files.map((f) => f.path)]));
  }

  async function add(): Promise<void> {
    if (readOnly || adding || !check.ok) return;
    setAdding(true);
    setAddError(null);
    try {
      const next = await onAdd(kind, check.path);
      const label = labelsOf(next).get(check.path) ?? baseName(check.path);
      const added = next.reports.find((r) => r.path === check.path);
      setText("");
      setAnnounce(added === undefined ? `Added ${label}.` : `Added ${label}. ${plural(contextCount(added.files), "context")}.`);
      inputRef.current?.focus();
    } catch (err) {
      setAddError(errorText(err));
    } finally {
      setAdding(false);
    }
  }

  async function remove(r: Report): Promise<void> {
    setActionError(null);
    const label = (view !== null ? labelsOf(view).get(r.path) : undefined) ?? baseName(r.path);
    try {
      await onRemove(r.kind, r.path);
      setAnnounce(`Removed ${label}. The file was not changed.`);
    } catch (err) {
      setActionError(errorText(err));
    }
  }

  function setBlockError(path: string, message: string | null): void {
    setBlockErrors((prev) => {
      const next = { ...prev };
      if (message === null) delete next[path];
      else next[path] = message;
      return next;
    });
  }

  async function showDetails(file: FileRep): Promise<void> {
    if (file.digest === null) return;
    setBlockError(file.path, null);
    try {
      const detail = await onProgramDetail(file.path, file.digest);
      setDetails((prev) => ({ ...prev, [file.path]: detail }));
    } catch (err) {
      setBlockError(file.path, errorText(err));
      onReload();
    }
  }

  async function trust(file: FileRep, label: string): Promise<void> {
    if (file.digest === null) return;
    setBlockError(file.path, null);
    try {
      await onTrust(file.path, file.digest);
      setAnnounce(`Trusted ${label}.`);
    } catch (err) {
      setBlockError(file.path, errorText(err));
      onReload();
    }
  }

  async function revoke(file: FileRep, label: string): Promise<void> {
    const key = revokeKey(file);
    if (key === null) return;
    setBlockError(file.path, null);
    try {
      const result = await onUntrust(key);
      setAnnounce(revokeAnnouncement(label, result.removed));
    } catch (err) {
      setBlockError(file.path, errorText(err));
    }
  }

  function reload(): void {
    if (loading) return;
    setDetails({});
    onReload();
  }

  const describedByAdd = [check.ok ? undefined : reasonId, readOnly ? readOnlyId : undefined].filter(Boolean).join(" ") || undefined;
  const labels = view === null ? new Map<string, string>() : labelsOf(view);
  const attention = extra.filter((r) => sourceHealth(r) === "unavailable").length;
  const allFiles = extra.flatMap((r) => r.files);
  const note = view === null ? null : terminalNote(allFiles, view.terminalDropped);
  const shadowed = view?.shadowed ?? [];
  const headline = shadowedHeadline(shadowed);

  return (
    <section aria-labelledby={headingId} data-testid="kubeconfig-sources" className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-2">
        <h3 id={headingId} className="text-sm font-semibold text-fg">
          Kubeconfig sources
        </h3>
        {attention > 0 && (
          <span className="inline-flex items-center gap-1 rounded border border-warn/40 px-1.5 py-0.5 text-xs text-warn">
            <Icon name="warning" className="shrink-0" />
            <span>{`${attention} needs attention`}</span>
          </span>
        )}
      </div>
      <p className="max-w-prose text-xs text-muted">
        Contexts from KUBECONFIG and ~/.kube/config are always listed. Add more files or folders; k8x only reads them and never changes them.
      </p>

      <div className="flex flex-col gap-1.5">
        <div className="flex flex-wrap items-center gap-2">
          <input
            ref={inputRef}
            id={pathId}
            data-testid="kubeconfig-path"
            type="text"
            aria-label="Path of a kubeconfig file or folder"
            placeholder="Path of a kubeconfig file or folder"
            autoComplete="off"
            spellCheck={false}
            value={text}
            disabled={readOnly}
            aria-describedby={readOnly ? readOnlyId : check.ok ? undefined : reasonId}
            onChange={(event) => {
              setText(event.target.value);
              setAddError(null);
            }}
            onKeyDown={(event) => {
              if (event.key === "Enter") {
                event.preventDefault();
                void add();
              }
            }}
            className={`${INPUT} mono`}
          />
          <div role="radiogroup" aria-label="Source kind" className="flex items-center gap-3 text-xs text-fg">
            {(["file", "folder"] as const).map((k) => (
              <label key={k} className="inline-flex items-center gap-1">
                <input
                  type="radio"
                  name={kindName}
                  checked={kind === k}
                  disabled={readOnly}
                  aria-describedby={readOnly ? readOnlyId : undefined}
                  onChange={() => setKind(k)}
                  className="accent-accent"
                />
                {k === "file" ? "File" : "Folder"}
              </label>
            ))}
          </div>
          <button
            type="button"
            className={PRIMARY}
            disabled={readOnly || !check.ok || adding}
            aria-describedby={describedByAdd}
            onClick={() => void add()}
          >
            Add
          </button>
        </div>
        {!check.ok && !readOnly && (
          <p id={reasonId} data-testid="kubeconfig-path-reason" className="text-xs text-faint">
            {check.reason}
          </p>
        )}
        {addError !== null && (
          <p role="alert" data-testid="kubeconfig-add-error" className="flex items-start gap-1.5 text-xs text-err">
            <Icon name="error" className="shrink-0" />
            <span>{addError}</span>
          </p>
        )}
        <div className="flex flex-wrap items-center gap-2">
          <button type="button" className={BUTTON} disabled aria-describedby={pasteId} aria-expanded={false}>
            Paste a kubeconfig instead ▸
          </button>
          <span id={pasteId} className="text-xs text-faint">
            {PASTE_REASON}
          </span>
        </div>
      </div>

      <div className="flex items-baseline justify-between">
        <h4 className="text-xs font-semibold text-fg">Sources</h4>
        {view !== null && <span className="text-xs text-faint">{`${extra.length} of ${MAX_EXTRA_SOURCES}`}</span>}
      </div>

      {view === null && loadFailed && (
        <p role="alert" className="flex items-start gap-1.5 text-xs text-err">
          <Icon name="error" className="shrink-0" />
          <span>Could not read the sources. Reload to try again.</span>
        </p>
      )}
      {view === null && !loadFailed && loading && (
        <div aria-busy="true" className="flex flex-col gap-2">
          {[0, 1].map((i) => (
            <div key={i} data-testid="kubeconfig-skeleton" className="h-12 rounded border border-border bg-bg2" />
          ))}
        </div>
      )}
      {view !== null && (
        <ul aria-label="Sources" aria-busy={loading} className="flex flex-col divide-y divide-border rounded border border-border">
          {extra.length === 0 && <li className="px-3 py-2 text-xs text-muted">No extra sources yet.</li>}
          {extra.map((r) => {
            const health = sourceHealth(r);
            const label = labels.get(r.path) ?? baseName(r.path);
            const failing = r.files.filter((f) => f.status !== "ok");
            const n = contextCount(r.files);
            return (
              <li key={`${r.kind}:${r.path}`} data-testid={`kubeconfig-source-${r.path}`} className="flex flex-col gap-1 bg-bg2 px-3 py-2 text-xs">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-medium text-fg">{label}</span>
                  <span className="text-muted">{r.kind === "file" ? "File" : "Folder"}</span>
                  <span className="flex min-w-0 flex-1 items-center gap-1.5 text-muted">
                    {health === "ok" && <CheckIcon />}
                    {health === "partial" && <Icon name="warning" className="shrink-0 text-warn" />}
                    {health === "unavailable" && <Icon name="error" className="shrink-0 text-err" />}
                    {health === "empty" && <Icon name="info" className="shrink-0" />}
                    <span>
                      {health === "unavailable"
                        ? statusCopy(r.status)
                        : health === "empty"
                          ? "No contexts in this folder"
                          : health === "partial"
                            ? `${plural(n, "context")} · ${plural(failing.length, "file")} skipped`
                            : plural(n, "context")}
                    </span>
                  </span>
                  <button
                    type="button"
                    className={`${BUTTON} hover:text-err`}
                    aria-label={`Remove ${label}`}
                    disabled={readOnly}
                    aria-describedby={readOnly ? readOnlyId : undefined}
                    onClick={() => void remove(r)}
                  >
                    Remove
                  </button>
                </div>
                <div className="flex items-center gap-2 text-faint">
                  <span title={r.path} className="mono min-w-0 truncate">
                    {r.path}
                  </span>
                  {r.truncated && <span>{`first ${FOLDER_MAX_FILES} files read`}</span>}
                </div>
                {failing.length > 0 && (
                  <ul className="flex flex-col gap-0.5">
                    {failing.slice(0, MAX_LISTED_FILES).map((f) => (
                      <li key={f.path} className="flex items-start gap-1.5 text-warn">
                        <Icon name="warning" className="shrink-0" />
                        <span>{`${baseName(f.path)} — ${statusCopy(f.status)}`}</span>
                      </li>
                    ))}
                    {failing.length > MAX_LISTED_FILES && <li className="text-muted">{`and ${failing.length - MAX_LISTED_FILES} more`}</li>}
                  </ul>
                )}
                {r.files
                  .filter((f) => f.status === "ok")
                  .map((f) => {
                    const refusals = [
                      ...new Set(
                        view.contextMeta
                          .filter((m) => m.file === f.path && m.unavailable !== null)
                          .map((m) => m.unavailable as UnavailableReason),
                      ),
                    ];
                    const fileLabel = labels.get(f.path) ?? baseName(f.path);
                    return (
                      <div key={f.path} className="flex flex-col gap-1">
                        {refusals.map((reason) => (
                          <p key={reason} className="flex items-start gap-1.5 text-err">
                            <Icon name="error" className="shrink-0" />
                            <span>{unavailableCopy(reason)}</span>
                          </p>
                        ))}
                        {refusals.length === 0 && (
                          <TrustBlockView
                            file={f}
                            detail={details[f.path] ?? null}
                            error={blockErrors[f.path] ?? null}
                            readOnly={readOnly}
                            readOnlyId={readOnlyId}
                            onShowDetails={() => void showDetails(f)}
                            onTrust={() => void trust(f, fileLabel)}
                            onRevoke={() => void revoke(f, fileLabel)}
                          />
                        )}
                        {!f.inTerminal && (
                          <p className="flex flex-wrap items-center gap-2 text-faint">
                            <span className="rounded border border-border px-1.5 py-0.5">Not in terminal</span>
                            <span>A terminal opens only trusted files without cross-file names.</span>
                          </p>
                        )}
                      </div>
                    );
                  })}
              </li>
            );
          })}
        </ul>
      )}
      {actionError !== null && (
        <p role="alert" className="flex items-start gap-1.5 text-xs text-err">
          <Icon name="error" className="shrink-0" />
          <span>{actionError}</span>
        </p>
      )}

      {headline !== null && (
        <div data-testid="kubeconfig-shadowed" role="status" className="flex flex-col gap-0.5 text-xs text-warn">
          <p className="flex items-start gap-1.5">
            <Icon name="warning" className="shrink-0" />
            <span>{headline}</span>
          </p>
          {shadowed.slice(0, MAX_LISTED_FILES).map((s) => (
            <p key={`${s.name}:${s.source}`} className="pl-5 text-muted">
              {shadowedLine(s, labels)}
            </p>
          ))}
          {shadowed.length > MAX_LISTED_FILES && <p className="pl-5 text-muted">{`and ${shadowed.length - MAX_LISTED_FILES} more`}</p>}
        </div>
      )}
      {note !== null && (
        <p className="flex items-start gap-1.5 text-xs text-warn">
          <Icon name="warning" className="shrink-0" />
          <span>{note}</span>
        </p>
      )}

      <div className="flex flex-wrap items-center gap-2">
        <button type="button" className={BUTTON} aria-busy={loading} onClick={reload}>
          Reload
        </button>
        <span className="text-xs text-faint">Reads the files again. Also happens when this window regains focus.</span>
      </div>
      <div role="status" data-testid="kubeconfig-live" className="sr-only">
        {announce}
      </div>
    </section>
  );
}
