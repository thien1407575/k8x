/**
 * CS-47 47-2 — Pods / ReplicaSets / Jobs / Claims sections of a workload overview (design.md §5).
 * Each section is independent: a failed list shows "Can't list <kind> (<code>)" and the rest renders.
 * Ownership is the selector + naming heuristic (`ownsChild` guard, OQ1). Cluster text via `displayText`.
 */
import type { ReactElement, ReactNode } from "react";
import IconButton from "../../icons/IconButton";
import { EMPTY_GLYPH } from "../../../lib/table/emptyGlyph";
import { displayText } from "../../../lib/inspect/inspect";
import { claimGroupsOf, ownsChild } from "../../../lib/inspect/workload/related";
import type { WorkloadKind } from "../../../lib/inspect/workload/health";
import { toneOfReady, toneOfStatus } from "../../../lib/table/statusTone";
import HealthChip from "./HealthChip";
import type { ChildRow, ChildSection, WorkloadChildren } from "./useWorkloadChildren";

export type ShowResource = (args: { gvr: string; namespace: string; select: string }) => void;
export type OpenLogs = (pod: { namespace: string; name: string }) => void;

export type WorkloadSectionsProps = {
  kind: WorkloadKind;
  name: string;
  namespace: string;
  doc: Record<string, unknown>;
  lists: WorkloadChildren;
  onShowResource?: ShowResource;
  onOpenLogs?: OpenLogs;
};

type Ready = Extract<ChildSection, { status: "ready" }>;

const JOBS_SHOWN = 10;

function cellOf(columns: readonly string[], row: ChildRow, column: string): string | null {
  const at = columns.findIndex((c) => c.toLowerCase() === column.toLowerCase());
  return at < 0 ? null : (row.cells[at] ?? null);
}

function Section({ title, testId, children }: { title: string; testId: string; children: ReactNode }): ReactElement {
  return (
    <section data-testid={testId} aria-label={title} className="border-b border-border px-3 py-2 text-xs">
      <h3 className="mb-1 font-semibold">{title}</h3>
      {children}
    </section>
  );
}

function Note({ children }: { children: ReactNode }): ReactElement {
  return <p className="text-muted">{children}</p>;
}

function ResourceLink({ gvr, namespace, name, onShowResource }: { gvr: string; namespace: string; name: string; onShowResource?: ShowResource }): ReactElement {
  if (onShowResource === undefined) return <span className="mono [overflow-wrap:anywhere]">{displayText(name)}</span>;
  return (
    <button
      type="button"
      onClick={() => onShowResource({ gvr, namespace, select: name })}
      className="mono text-left text-accent [overflow-wrap:anywhere] hover:underline focus-visible:ring-2 focus-visible:ring-accent"
    >
      {displayText(name)}
    </button>
  );
}

function statusChip(status: string | null): ReactElement {
  return <HealthChip tone={toneOfStatus(status)} label={status === null ? EMPTY_GLYPH : displayText(status)} />;
}

/** idle → nothing; loading / error → local note; ready → `render`. */
function Listed({
  title,
  testId,
  section,
  kindLabel,
  render,
}: {
  title: string;
  testId: string;
  section: ChildSection;
  kindLabel: string;
  render: (s: Ready) => { heading: string; body: ReactNode };
}): ReactElement | null {
  if (section.status === "idle") return null;
  if (section.status === "loading") {
    return (
      <Section title={title} testId={testId}>
        <Note>Loading…</Note>
      </Section>
    );
  }
  if (section.status === "error") {
    return (
      <Section title={title} testId={testId}>
        <Note>{`Can't list ${kindLabel} (${displayText(section.code)})`}</Note>
      </Section>
    );
  }
  const out = render(section);
  return (
    <Section title={out.heading} testId={testId}>
      {out.body}
    </Section>
  );
}

export default function WorkloadSections({ kind, name, namespace, doc, lists, onShowResource, onOpenLogs }: WorkloadSectionsProps): ReactElement {
  const parent = { kind, name };
  return (
    <>
      <Listed
        title="Pods"
        testId="workload-pods"
        kindLabel="Pods"
        section={lists.pods}
        render={(s) => {
          const rows = s.rows.filter((r) => ownsChild(parent, "Pod", r.name));
          const ready = rows.filter((r) => toneOfReady(cellOf(s.columns, r, "Ready")) === "ok").length;
          return {
            heading: `Pods ${rows.length} · ${ready}/${rows.length} ready`,
            body:
              rows.length === 0 ? (
                <Note>No pods</Note>
              ) : (
                <ul className="flex flex-col gap-1">
                  {rows.map((r) => (
                    <li key={r.name} className="flex items-center gap-2">
                      <span className="min-w-0 flex-1">
                        <ResourceLink gvr="v1/pods" namespace={namespace} name={r.name} onShowResource={onShowResource} />
                      </span>
                      {statusChip(cellOf(s.columns, r, "Status"))}
                      <span className="text-muted">{`Restarts ${displayText(cellOf(s.columns, r, "Restarts") ?? EMPTY_GLYPH)}`}</span>
                      <span className="mono text-muted">{displayText(cellOf(s.columns, r, "Node") ?? EMPTY_GLYPH)}</span>
                      {onOpenLogs !== undefined && (
                        <IconButton icon="logs" label={`Logs for ${displayText(r.name)}`} onClick={() => onOpenLogs({ namespace, name: r.name })} />
                      )}
                    </li>
                  ))}
                </ul>
              ),
          };
        }}
      />
      <Listed
        title="ReplicaSets"
        testId="workload-replicasets"
        kindLabel="ReplicaSets"
        section={lists.replicaSets}
        render={(s) => {
          const rows = s.rows.filter((r) => ownsChild(parent, "ReplicaSet", r.name));
          const current = rows
            .filter((r) => Number.parseInt(cellOf(s.columns, r, "Ready") ?? "0", 10) > 0)
            .reduce<ChildRow | null>((best, r) => (best === null || (r.createdAt ?? "") > (best.createdAt ?? "") ? r : best), null);
          return {
            heading: `ReplicaSets ${rows.length}`,
            body:
              rows.length === 0 ? (
                <Note>No ReplicaSets</Note>
              ) : (
                <ul className="flex flex-col gap-1">
                  {rows.map((r) => (
                    <li key={r.name} className="flex items-center gap-2">
                      <span className="min-w-0 flex-1">
                        <ResourceLink gvr="apps/v1/replicasets" namespace={namespace} name={r.name} onShowResource={onShowResource} />
                      </span>
                      <span className="text-muted">{`Ready ${displayText(cellOf(s.columns, r, "Ready") ?? EMPTY_GLYPH)}`}</span>
                      {r === current && <HealthChip tone="info" label="current" />}
                    </li>
                  ))}
                </ul>
              ),
          };
        }}
      />
      <Listed
        title="Jobs"
        testId="workload-jobs"
        kindLabel="Jobs"
        section={lists.jobs}
        render={(s) => {
          const rows = s.rows
            .filter((r) => ownsChild(parent, "Job", r.name))
            .sort((a, b) => (b.createdAt ?? "").localeCompare(a.createdAt ?? ""));
          const shown = rows.slice(0, JOBS_SHOWN);
          return {
            heading: `Jobs ${rows.length}`,
            body:
              rows.length === 0 ? (
                <Note>No jobs yet</Note>
              ) : (
                <>
                  <ul className="flex flex-col gap-1">
                    {shown.map((r) => (
                      <li key={r.name} className="flex items-center gap-2">
                        <span className="min-w-0 flex-1">
                          <ResourceLink gvr="batch/v1/jobs" namespace={namespace} name={r.name} onShowResource={onShowResource} />
                        </span>
                        {statusChip(cellOf(s.columns, r, "Status"))}
                      </li>
                    ))}
                  </ul>
                  {rows.length > JOBS_SHOWN && onShowResource !== undefined && (
                    <button
                      type="button"
                      onClick={() => onShowResource({ gvr: "batch/v1/jobs", namespace, select: shown[0].name })}
                      className="mt-1 text-accent hover:underline focus-visible:ring-2 focus-visible:ring-accent"
                    >
                      {`Show all ${rows.length}`}
                    </button>
                  )}
                </>
              ),
          };
        }}
      />
      {kind === "StatefulSet" && (
        <Listed
          title="Claims"
          testId="workload-claims"
          kindLabel="PersistentVolumeClaims"
          section={lists.claims}
          render={(s) => {
            const groups = claimGroupsOf(doc, name);
            const byName = new Map(s.rows.map((r) => [r.name, r]));
            return {
              heading: `Claims ${groups.reduce((n, g) => n + g.claims.length, 0)}`,
              body:
                groups.length === 0 ? (
                  <Note>No volume claim templates</Note>
                ) : (
                  <ul className="flex flex-col gap-1">
                    {groups.flatMap((g) =>
                      g.claims.map((c) => {
                        const row = byName.get(c);
                        return (
                          <li key={c} className="flex items-center gap-2">
                            <span className="min-w-0 flex-1">
                              {row === undefined ? (
                                <span className="mono [overflow-wrap:anywhere]">{displayText(c)}</span>
                              ) : (
                                <ResourceLink gvr="v1/persistentvolumeclaims" namespace={namespace} name={c} onShowResource={onShowResource} />
                              )}
                            </span>
                            {row === undefined ? <HealthChip tone="muted" label="Not created" /> : statusChip(cellOf(s.columns, row, "Status"))}
                          </li>
                        );
                      }),
                    )}
                  </ul>
                ),
            };
          }}
        />
      )}
    </>
  );
}
