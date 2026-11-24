/**
 * YAML activity body: view → edit → server dry-run → diff → confirm → SSA
 * apply (CS-09-2, Zone C). Frozen contract:
 * openspec/changes/cs-09-yaml-apply/design.md §4.3 (pinned by
 * `ManifestEditor.test.tsx`); layout/copy beyond the pinned ids and strings
 * come from the approved `ui-ux.md` (design gate, DECISIONS #28).
 *
 * Editor = the `CodeEditor` seam (CS-13): Monaco YAML when a Worker exists,
 * the plain `<textarea>` fallback otherwise (same contract as CS-09). Diff =
 * `lineDiff` (pure TS). Nothing is written to the cluster before the user
 * confirms Apply; overriding field owners needs its own confirm AND a new
 * forced dry-run + diff + Apply confirm (two explicit confirms, D9/T4).
 *
 * State machine (ui-ux §4): loading → populated/edited → reviewing →
 * diff/no-change/conflict/invalid/error → apply confirm → applying →
 * applied. A dry-run result that lands after the text changed is discarded
 * (§4.5 — seq + text guard). `locked` (stale/disconnected tab, R6/§4.15)
 * never loads, keeps the text read-only and hides Review/Apply. Dirty
 * reporting (`onDirtyChange`) backs the App-level discard confirm (R4).
 */
import { useEffect, useId, useMemo, useRef, useState } from "react";
import Icon from "../icons/Icon";
import { SAFE_DISABLED_CLASS, SafeReason, useSafeNudge } from "../mutation/ResourceActions";
import { errorText } from "../inspector/InspectorView";
import {
  applyManifest,
  dryRunManifest,
  viewManifest,
  MAX_MANIFEST_TEXT_BYTES,
  textBytes,
  type ApplyArgs,
  type ApplyOutcome,
  type DryRunArgs,
  type DryRunOutcome,
  type ManifestView,
  type ResourceRef,
} from "../../lib/manifest/manifest";
import type { SchemaCache } from "../../lib/schema/schemaCache";
import { toSchemaEntry, type KindSchemaWire } from "../../lib/schema/schemaEntry";
import { CodeEditor } from "./CodeEditor";
import { ConfirmPanel } from "./ConfirmPanel";
import { ManifestConflicts } from "./ManifestConflicts";
import { ManifestDiff } from "./ManifestDiff";
import { ManifestInvalid } from "./ManifestInvalid";
import { ManifestNote } from "./ManifestNote";
import { SchemaChip } from "./SchemaChip";

export type LoadManifest = (clusterId: string, target: ResourceRef) => Promise<ManifestView>;
export type DryRunManifest = (args: DryRunArgs) => Promise<DryRunOutcome>;
export type ApplyManifest = (args: ApplyArgs) => Promise<ApplyOutcome>;

export type ManifestEditorProps = {
  clusterId: string;
  target: ResourceRef;
  /** Absent ⇒ `viewManifest`. */
  loadManifest?: LoadManifest;
  /** Absent ⇒ `dryRunManifest`. */
  dryRun?: DryRunManifest;
  /** Absent ⇒ `applyManifest`. */
  apply?: ApplyManifest;
  /** Stale/disconnected lock note (ui-ux §4.15, R6); non-null ⇒ read-only, no IPC. */
  locked?: string | null;
  /** Unsent-edit reporting for the App's discard confirm (R4). */
  onDirtyChange?: (dirty: boolean) => void;
  /** The locked tab's "Close tab" action (§4.15). */
  onClose?: () => void;
  /**
   * CS-13-6 (frozen): shared kind-schema cache. Absent ⇒
   * no schema request and no chip (existing tests stay IPC-free). Present ⇒
   * `get(clusterId, gvr)` runs in parallel with the manifest load, never for
   * core `secrets` and never while `locked`.
   */
  schemaCache?: SchemaCache;
  /** CS-37 (37-3b): this window's cluster is safe ⇒ read-only, Apply disabled. */
  safeCluster?: boolean;
  /** CS-37: opens Settings › Clusters (reason line link). */
  onOpenClusters?: () => void;
};

/** The forced-apply warning — above the diff AND repeated in the Apply confirm (§4.10b). */
const FORCED_NOTICE = "Forced: other managers' fields will be taken over.";

/** Skeleton bar widths (%), content-shaped like the textarea (§4.1). */
const SKELETON_WIDTHS = [55, 80, 40, 70, 62, 30, 75, 48];

/** CS-13-6: unique model-URI id per mounted editor (`modelUri(editorId)`). */
let nextEditorId = 0;

/** Core `secrets` never get a schema request (design T6); a CR named
 *  `secrets` in a non-core group is not a Secret and does. */
function isCoreSecret(target: ResourceRef): boolean {
  return target.group === "" && target.version === "v1" && target.resource === "secrets";
}

export function ManifestEditor({
  clusterId,
  target,
  loadManifest = viewManifest,
  dryRun = dryRunManifest,
  apply = applyManifest,
  locked = null,
  onDirtyChange,
  onClose,
  schemaCache,
  safeCluster,
  onOpenClusters,
}: ManifestEditorProps) {
  const [view, setView] = useState<ManifestView | null>(null);
  const [text, setText] = useState("");
  /** Loaded or last-applied text — the dirty baseline. */
  const [baseText, setBaseText] = useState("");
  const [loadError, setLoadError] = useState<string | null>(null);
  /** The in-flight dry-run (seq + sent text); null = none. */
  const [review, setReview] = useState<{ seq: number; text: string } | null>(null);
  /** The last settled dry-run/apply outcome; shown only while its text is current. */
  const [result, setResult] = useState<{ text: string; outcome: DryRunOutcome | ApplyOutcome } | null>(null);
  const [dryError, setDryError] = useState<string | null>(null);
  const [applyBusy, setApplyBusy] = useState(false);
  const [applyError, setApplyError] = useState<string | null>(null);
  const [applied, setApplied] = useState<string | null>(null);
  const [confirm, setConfirm] = useState<"apply" | "force" | null>(null);
  /** CS-13-6: settled kind schema of the current target; null = loading/none. */
  const [schemaWire, setSchemaWire] = useState<KindSchemaWire | null>(null);
  /** CS-13-6 U1: Monaco marker count of this editor (textarea never reports). */
  const [problemCount, setProblemCount] = useState(0);
  /** One id per mounted editor — the model URI is `modelUri(editorId)`. */
  const [editorId] = useState(() => nextEditorId++);

  /** Bumps per dry-run — a superseded settle never touches the new run's state. */
  const seqRef = useRef(0);
  const textRef = useRef(text);
  textRef.current = text;
  const aliveRef = useRef(true);
  const onDirtyChangeRef = useRef(onDirtyChange);
  onDirtyChangeRef.current = onDirtyChange;
  const applyBtnRef = useRef<HTMLButtonElement | null>(null);
  const forceBtnRef = useRef<HTMLButtonElement | null>(null);

  const objectLabel = target.resource === "pods" ? `pod/${target.name}` : `${target.resource}/${target.name}`;
  const nsLabel = target.namespace ?? "cluster-scoped";
  /** Scalar identity of `target` — App rebuilds the object every render. */
  const targetKey = `${target.group}|${target.version}|${target.resource}|${target.namespace ?? ""}|${target.name}`;

  /** CS-37: safe cluster ⇒ the editor stays viewable but read-only, Review/Apply disabled (OQ-37-5). */
  const safe = safeCluster === true;
  const { nudge: safeNudge, live: safeLive } = useSafeNudge();
  const safeReasonId = useId();
  const editable = view !== null && view.editable && locked === null && !safe;
  const overCap = textBytes(text) > MAX_MANIFEST_TEXT_BYTES;
  /** Independent of `locked`: a stale tab with unsent edits still prompts on close (R4). */
  const dirty = view !== null && view.editable && text !== baseText;
  /** Write actions exist only on a live, editable tab (R6, DECISIONS #34). */
  const canWrite = locked === null && editable;
  const outcome = result !== null && result.text === text ? result.outcome : null;
  const ready = outcome !== null && outcome.type === "ready" ? outcome : null;
  const canReview = editable && !overCap && dirty && review === null && !applyBusy && confirm === null;
  const showReview = locked === null && loadError === null && (view === null || view.editable);
  const readOnly = !editable || applyBusy;
  const error = loadError ?? dryError ?? applyError;

  // Mount/unmount: late IPC settles are dropped; the App's dirty map is cleared.
  useEffect(() => {
    aliveRef.current = true;
    return () => {
      aliveRef.current = false;
      onDirtyChangeRef.current?.(false);
    };
  }, []);

  // Load (or reload on unlock/target change). A locked tab NEVER loads (R6)
  // and locking after load keeps the text — the early return preserves state.
  useEffect(() => {
    if (locked !== null) return;
    let cancelled = false;
    seqRef.current += 1; // invalidate any in-flight dry-run of the previous load
    setView(null);
    setText("");
    setBaseText("");
    setLoadError(null);
    setReview(null);
    setResult(null);
    setDryError(null);
    setApplyError(null);
    setApplied(null);
    setConfirm(null);
    setSchemaWire(null);
    setProblemCount(0);
    // CS-13-6: the kind schema is requested in parallel with the manifest
    // load — never for core Secrets (T6) and never while locked (early
    // return above). `get` never rejects; a late settle of a superseded
    // target is dropped by `cancelled`. The chip shows loading until then.
    if (schemaCache !== undefined && !isCoreSecret(target)) {
      schemaCache
        .get(clusterId, { group: target.group, version: target.version, resource: target.resource })
        .then((wire) => {
          if (cancelled) return;
          setSchemaWire(wire);
        });
    }
    loadManifest(clusterId, target).then(
      (v) => {
        if (cancelled) return;
        setView(v);
        setText(v.text);
        setBaseText(v.text);
      },
      (err: unknown) => {
        if (cancelled) return;
        setLoadError(errorText(err));
      },
    );
    return () => {
      cancelled = true;
    };
    // `targetKey` stands in for `target`; the loaders are stable (adapter or
    // injected fakes) — re-running on their identity would reload every render.
  }, [clusterId, targetKey, locked]);

  // R6: locking drops any diff/confirm/in-flight review so nothing on a stale
  // tab stays actionable; the bumped seq discards late dry-run settles.
  useEffect(() => {
    if (locked === null) return;
    seqRef.current += 1;
    setReview(null);
    setResult(null);
    setConfirm(null);
  }, [locked]);

  // R4: report unsent edits (and clean again on revert/apply/unmount).
  useEffect(() => {
    onDirtyChangeRef.current?.(dirty);
  }, [dirty]);

  /** Any edit drops the stale diff/result/confirm — Apply never outlives its text. */
  const onEdit = (value: string): void => {
    setText(value);
    setResult(null);
    setDryError(null);
    setApplyError(null);
    setApplied(null);
    setConfirm(null);
  };

  /** One server dry-run of the CURRENT text; late/edited settles are discarded (§4.5). */
  const runDryRun = (force: boolean): void => {
    if (!editable || applyBusy) return;
    const sentText = textRef.current;
    if (textBytes(sentText) > MAX_MANIFEST_TEXT_BYTES) return;
    seqRef.current += 1;
    const seq = seqRef.current;
    setReview({ seq, text: sentText });
    setResult(null);
    setDryError(null);
    setApplyError(null);
    setApplied(null);
    setConfirm(null);
    void dryRun({ clusterId, target, text: sentText, force }).then(
      (out) => {
        if (!aliveRef.current || seqRef.current !== seq) return;
        if (textRef.current !== sentText) {
          setReview(null); // the user kept typing — no diff for an old text
          return;
        }
        setReview(null);
        setResult({ text: sentText, outcome: out });
      },
      (err: unknown) => {
        if (!aliveRef.current || seqRef.current !== seq) return;
        if (textRef.current !== sentText) {
          setReview(null);
          return;
        }
        setReview(null);
        setDryError(errorText(err));
      },
    );
  };

  /** Apply sends ONLY the ticket — the body/force live in the dry-run (T4). */
  const onApplyOk = (): void => {
    if (!canWrite || ready === null || !ready.changed || applyBusy) return;
    setApplyBusy(true);
    void apply({ clusterId, ticketId: ready.ticketId }).then(
      (out) => {
        if (!aliveRef.current) return;
        setApplyBusy(false);
        setConfirm(null);
        if (out.type === "applied") {
          setText(out.text);
          setBaseText(out.text);
          setResult(null);
          setApplied(`Applied ${objectLabel}. The text below is the server's result.`);
        } else {
          // B14: conflict/invalid at apply time — shown against the current text.
          setResult({ text: textRef.current, outcome: out });
        }
      },
      (err: unknown) => {
        if (!aliveRef.current) return;
        setApplyBusy(false);
        setConfirm(null);
        setResult(null); // the ticket is consumed — a new Review is required (L3)
        setApplyError(errorText(err));
      },
    );
  };

  const describedBy =
    locked !== null
      ? "manifest-stale"
      : view !== null && !view.editable
        ? "manifest-readonly"
        : editable && overCap
          ? "manifest-too-large"
          : undefined;

  /** CS-13-6: chip + editor schema only on a live tab with a cache; core
   *  Secrets never participate (T6). Memoised: parsing a 2 MiB schema on
   *  every keystroke would block the UI thread. */
  const showSchema = schemaCache !== undefined && locked === null && !isCoreSecret(target);
  const schemaEntry = useMemo(
    () => (schemaWire === null ? null : toSchemaEntry(editorId, schemaWire)),
    [editorId, schemaWire],
  );

  return (
    <section
      data-testid="manifest-editor"
      aria-label="YAML"
      className="flex min-h-0 flex-1 flex-col gap-3 overflow-auto p-3"
    >
      {/* Toolbar: object identity + the single Review button (§4.3–4.5). */}
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs">
        <span className="mono font-medium text-fg">{objectLabel}</span>
        <span className="text-muted">
          ns {nsLabel} · cluster {clusterId} · {view !== null ? view.format.toUpperCase() : "YAML"}
        </span>
        {dirty && <span className="text-warn">edited</span>}
        <span className="ml-auto flex flex-wrap items-center gap-2">
          {showSchema && <SchemaChip wire={schemaWire} />}
          {/* CS-13-6 U1 (amendment fee7656): Monaco marker count, plain text
              in a polite live region, hidden at 0. Never blocks Review. */}
          {problemCount > 0 && (
            <span data-testid="manifest-problem-count" aria-live="polite" className="text-warn">
              {problemCount} schema problem{problemCount === 1 ? "" : "s"}
            </span>
          )}
          {review !== null && (
            <span role="status" className="text-muted">
              Checking with the server…
            </span>
          )}
          {showReview && view !== null && !dirty && review === null && (
            <span className="text-muted">Edit the text to review</span>
          )}
          {/* R1 (design-review): comments are dropped on Review — say so, but only
              for an editable YAML view (mock mode stays JSON and keeps comments). */}
          {view !== null && view.format === "yaml" && editable && (
            <span data-testid="manifest-comment-hint" className="text-muted">
              Comments are not kept when you review.
            </span>
          )}
          {showReview && (
            <button
              type="button"
              data-testid="manifest-review"
              disabled={!canReview && !safe}
              aria-disabled={safe ? true : undefined}
              aria-describedby={safe ? safeReasonId : undefined}
              onClick={() => (safe ? safeNudge() : runDryRun(false))}
              className={`rounded border border-accent/40 bg-accent/10 px-3 py-1 text-accent hover:text-fg disabled:opacity-50 ${
                safe ? SAFE_DISABLED_CLASS : ""
              }`}
            >
              Review changes
            </button>
          )}
        </span>
      </div>

      {error !== null && (
        <div
          data-testid="manifest-error"
          role="alert"
          className="rounded border border-err/40 bg-err/10 px-3 py-2 text-xs"
        >
          <p className="flex items-start gap-1 font-medium text-err">
            <Icon name="error" className="shrink-0" />
            <span className="break-words">{error}</span>
          </p>
          <p className="mt-1 text-muted">
            {loadError !== null ? "Close and reopen the tab to retry." : "Press Review changes to try again."}
          </p>
        </div>
      )}

      {safe && locked === null && (
        <div data-testid="manifest-safe" className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            data-testid="manifest-apply"
            aria-disabled="true"
            aria-describedby={safeReasonId}
            onClick={safeNudge}
            className={`rounded border border-accent/40 bg-accent/10 px-3 py-1 text-xs text-accent ${SAFE_DISABLED_CLASS}`}
          >
            Apply
          </button>
          <SafeReason id={safeReasonId} onOpenClusters={onOpenClusters} />
          {safeLive}
        </div>
      )}

      {locked !== null && (
        <div className="flex flex-wrap items-center gap-2">
          <ManifestNote testId="manifest-stale" icon="warning" className="text-warn">
            {locked}
          </ManifestNote>
          {onClose !== undefined && (
            <button
              type="button"
              data-testid="manifest-close-tab"
              onClick={onClose}
              className="rounded border border-border bg-panel px-3 py-1 text-xs text-muted hover:text-fg"
            >
              Close tab
            </button>
          )}
        </div>
      )}

      {view !== null && !view.editable && (
        <ManifestNote testId="manifest-readonly" icon="info">
          {view.masked
            ? "Secret values are masked and cannot be edited here."
            : "This object is larger than 1 MiB and is shown read-only."}
        </ManifestNote>
      )}

      {editable && overCap && (
        <ManifestNote testId="manifest-too-large" icon="warning" className="text-warn">
          Text is over the 1 MiB limit. Remove content to review.
        </ManifestNote>
      )}

      {view === null && locked === null ? (
        loadError === null ? (
          <div data-testid="manifest-loading" aria-hidden="true" className="flex flex-col gap-2 p-1">
            {SKELETON_WIDTHS.map((w, i) => (
              <div key={i} className="h-3.5 animate-pulse rounded bg-panel2" style={{ width: `${w}%` }} />
            ))}
          </div>
        ) : null
      ) : (
        <CodeEditor
          value={text}
          onChange={onEdit}
          readOnly={readOnly}
          ariaLabel={`Manifest of ${objectLabel}`}
          schema={schemaEntry}
          editorId={editorId}
          describedBy={describedBy}
          onProblemCount={setProblemCount}
        />
      )}

      {applied !== null && (
        <p data-testid="manifest-status" role="status" className="flex items-start gap-1 text-xs text-ok">
          <Icon name="check" className="shrink-0" />
          <span className="break-words">{applied}</span>
        </p>
      )}

      {ready !== null && !ready.changed && (
        <ManifestNote testId="manifest-no-changes" icon="info">
          The server reports no change for this edit.
        </ManifestNote>
      )}

      {canWrite && ready !== null && ready.changed && (
        <div className="flex flex-col gap-2">
          {ready.force && (
            <ManifestNote testId="manifest-forced-note" icon="warning" className="text-warn">
              {FORCED_NOTICE}
            </ManifestNote>
          )}
          <p className="text-xs text-muted">Server dry-run result — live → server result:</p>
          <ManifestDiff live={ready.live} result={ready.result} />
          <div>
            <button
              type="button"
              ref={applyBtnRef}
              data-testid="manifest-apply"
              disabled={applyBusy}
              onClick={() => setConfirm("apply")}
              className="rounded border border-accent/40 bg-accent/10 px-3 py-1 text-xs text-accent hover:text-fg disabled:opacity-50"
            >
              Apply
            </button>
          </div>
          {confirm === "apply" && (
            <ConfirmPanel
              testId="manifest-apply-confirm"
              title={`Apply changes to ${objectLabel} in ${nsLabel} on ${clusterId}?`}
              body={
                <>
                  <p>Writes exactly the diff above (field manager &quot;k8x&quot;).</p>
                  {ready.force && <p className="text-warn">{FORCED_NOTICE}</p>}
                </>
              }
              okLabel={applyBusy ? "Applying…" : "Apply to cluster"}
              busy={applyBusy}
              onOk={onApplyOk}
              onCancel={() => setConfirm(null)}
              returnFocusRef={applyBtnRef}
            />
          )}
        </div>
      )}

      {canWrite && outcome !== null && outcome.type === "conflict" && (
        <div className="flex flex-col gap-2">
          <ManifestConflicts
            conflicts={outcome.conflicts}
            onForce={() => {
              if (canWrite) setConfirm("force");
            }}
            forceRef={forceBtnRef}
          />
          {confirm === "force" && (
            <ConfirmPanel
              testId="manifest-force-confirm"
              title={`Take ownership of ${outcome.conflicts.length} fields from other managers?`}
              body={
                <p>
                  Their controllers or tools may overwrite them again. Nothing is written yet: k8x runs a new server
                  check and shows the diff.
                </p>
              }
              okLabel="Check with override"
              onOk={() => {
                setConfirm(null);
                runDryRun(true);
              }}
              onCancel={() => setConfirm(null)}
              returnFocusRef={forceBtnRef}
            />
          )}
        </div>
      )}

      {outcome !== null && outcome.type === "invalid" && <ManifestInvalid causes={outcome.causes} />}
    </section>
  );
}