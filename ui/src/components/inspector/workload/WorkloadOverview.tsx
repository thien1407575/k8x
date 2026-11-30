/**
 * CS-47 47-2 — workload block at the top of the Overview tab (design.md §8):
 * banner · summary facts · Pods / ReplicaSets / Jobs / Claims · Conditions. Pure view: the host computes
 * health, warnings and child lists. Cluster text only through `displayText`.
 */
import { useEffect, useState, type ReactElement, type ReactNode } from "react";
import Icon from "../../icons/Icon";
import { EMPTY_GLYPH } from "../../../lib/table/emptyGlyph";
import { displayText } from "../../../lib/inspect/inspect";
import { nextRunOf } from "../../../lib/inspect/workload/cron";
import { podSelectorOf } from "../../../lib/inspect/workload/related";
import type { WarningSummary, WorkloadHealth, WorkloadKind } from "../../../lib/inspect/workload/health";
import ConditionsTable from "./ConditionsTable";
import WorkloadSections, { type OpenLogs, type ShowResource } from "./WorkloadSections";
import type { WorkloadChildren } from "./useWorkloadChildren";

type Rec = Record<string, unknown>;
const rec = (v: unknown): Rec => (typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Rec) : {});
const str = (v: unknown): string | null => (typeof v === "string" && v !== "" ? v : null);
const numText = (v: unknown): string => (typeof v === "number" && Number.isFinite(v) ? String(v) : EMPTY_GLYPH);

const TICK_MS = 30_000;

export type WorkloadOverviewProps = {
  kind: WorkloadKind;
  name: string;
  namespace: string;
  doc: Rec;
  health: WorkloadHealth;
  warnings: WarningSummary | null;
  lists: WorkloadChildren;
  /** The Overview tab is the selected one (the relative time ticks only then). */
  active: boolean;
  onShowEvents: () => void;
  onShowResource?: ShowResource;
  onOpenLogs?: OpenLogs;
};

function Fact({ label, children }: { label: string; children: ReactNode }): ReactElement {
  return (
    <span className="inline-flex gap-1">
      <span className="text-muted">{label}</span>
      <span className="mono [overflow-wrap:anywhere]">{children}</span>
    </span>
  );
}

const pad2 = (n: number): string => String(n).padStart(2, "0");

function utcText(d: Date): string {
  return `${d.getUTCFullYear()}-${pad2(d.getUTCMonth() + 1)}-${pad2(d.getUTCDate())} ${pad2(d.getUTCHours())}:${pad2(d.getUTCMinutes())} UTC`;
}

function inText(ms: number): string {
  const min = Math.max(0, Math.round(ms / 60_000));
  if (min < 60) return `in ${min}m`;
  const h = Math.round(min / 60);
  return h < 48 ? `in ${h}h` : `in ${Math.round(h / 24)}d`;
}

function durationText(start: unknown, end: unknown, now: number): string {
  const s = typeof start === "string" ? Date.parse(start) : NaN;
  if (Number.isNaN(s)) return EMPTY_GLYPH;
  const e = typeof end === "string" ? Date.parse(end) : now;
  const sec = Math.max(0, Math.round(((Number.isNaN(e) ? now : e) - s) / 1000));
  return sec < 60 ? `${sec}s` : sec < 3600 ? `${Math.floor(sec / 60)}m` : `${Math.floor(sec / 3600)}h`;
}

function NextRun({ doc, now }: { doc: Rec; now: number }): ReactElement {
  const spec = rec(doc.spec);
  const schedule = str(spec.schedule) ?? "";
  const zone = str(spec.timeZone);
  let main: string;
  if (spec.suspend === true) {
    main = "Suspended — no next run";
  } else {
    const r = nextRunOf(schedule, new Date(now), zone);
    main =
      r.kind === "at"
        ? `Next run · ${utcText(r.at)} · ${inText(r.at.getTime() - now)}`
        : r.kind === "unsupported"
          ? `Next run not computed for timeZone ${displayText(zone ?? "")}`
          : "Schedule not recognised";
  }
  return (
    <span data-testid="workload-next-run" className="inline-flex flex-wrap gap-x-2">
      <span>{main}</span>
      <span className="mono text-muted [overflow-wrap:anywhere]">{displayText(schedule)}</span>
    </span>
  );
}

function Facts({ kind, doc, now }: { kind: WorkloadKind; doc: Rec; now: number }): ReactElement {
  const spec = rec(doc.spec);
  const status = rec(doc.status);
  const desired = typeof spec.replicas === "number" ? spec.replicas : 1;
  switch (kind) {
    case "Deployment":
      return (
        <>
          <Fact label="Replicas">{`${numText(status.readyReplicas ?? 0)}/${desired} ready`}</Fact>
          <Fact label="Strategy">{displayText(str(rec(spec.strategy).type) ?? EMPTY_GLYPH)}</Fact>
          <Fact label="Selector">{displayText(podSelectorOf(doc) ?? "No selector")}</Fact>
        </>
      );
    case "DaemonSet":
      return (
        <>
          <Fact label="Desired">{numText(status.desiredNumberScheduled)}</Fact>
          <Fact label="Ready">{numText(status.numberReady)}</Fact>
          <Fact label="Misscheduled">{numText(status.numberMisscheduled)}</Fact>
        </>
      );
    case "StatefulSet":
      return (
        <>
          <Fact label="Replicas">{`${numText(status.readyReplicas ?? 0)}/${desired} ready`}</Fact>
          <Fact label="Pod management">{displayText(str(spec.podManagementPolicy) ?? EMPTY_GLYPH)}</Fact>
          <Fact label="Update strategy">{displayText(str(rec(spec.updateStrategy).type) ?? EMPTY_GLYPH)}</Fact>
        </>
      );
    case "Job":
      return (
        <>
          <Fact label="Completions">{numText(spec.completions)}</Fact>
          <Fact label="Parallelism">{numText(spec.parallelism)}</Fact>
          <Fact label="Duration">{durationText(status.startTime, status.completionTime, now)}</Fact>
          <Fact label="Backoff">{numText(spec.backoffLimit)}</Fact>
        </>
      );
    case "CronJob":
      return (
        <>
          <Fact label="Schedule">{displayText(str(spec.schedule) ?? EMPTY_GLYPH)}</Fact>
          <Fact label="Next run">
            <NextRun doc={doc} now={now} />
          </Fact>
          <Fact label="Concurrency">{displayText(str(spec.concurrencyPolicy) ?? EMPTY_GLYPH)}</Fact>
          <Fact label="Last schedule">{displayText(str(status.lastScheduleTime) ?? EMPTY_GLYPH)}</Fact>
          <Fact label="Suspend">{spec.suspend === true ? "Yes" : "No"}</Fact>
        </>
      );
  }
}

export default function WorkloadOverview(props: WorkloadOverviewProps): ReactElement {
  const { kind, doc, health, warnings, active } = props;
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!active || kind !== "CronJob") return;
    setNow(Date.now());
    const id = setInterval(() => setNow(Date.now()), TICK_MS);
    return () => clearInterval(id);
  }, [active, kind]);

  const banner = health.tone === "warn" || health.tone === "err";
  return (
    <div data-testid="workload-overview">
      {banner && (
        <div
          data-testid="workload-banner"
          role="status"
          className={`flex flex-wrap items-center gap-2 border-b border-border px-3 py-2 text-xs ${health.tone === "err" ? "bg-err/10 text-err" : "bg-warn/10 text-warn"}`}
        >
          <Icon name={health.tone === "err" ? "error" : "warning"} className="shrink-0" />
          <span className="font-medium">{health.label}</span>
          {health.reasons.map((r) => (
            <span key={r} className="text-fg [overflow-wrap:anywhere]">
              {displayText(r)}
            </span>
          ))}
          {warnings !== null && warnings.count > 0 && (
            <button
              type="button"
              onClick={props.onShowEvents}
              className="ml-auto rounded border border-border px-2 py-0.5 text-fg hover:text-accent focus-visible:ring-2 focus-visible:ring-accent"
            >
              {`View ${warnings.count} warning event${warnings.count === 1 ? "" : "s"}`}
            </button>
          )}
        </div>
      )}
      <div data-testid="workload-facts" className="flex flex-wrap gap-x-3 gap-y-1 border-b border-border px-3 py-2 text-xs">
        <Facts kind={kind} doc={doc} now={now} />
      </div>
      <WorkloadSections
        kind={kind}
        name={props.name}
        namespace={props.namespace}
        doc={doc}
        lists={props.lists}
        onShowResource={props.onShowResource}
        onOpenLogs={props.onOpenLogs}
      />
      <ConditionsTable doc={doc} />
    </div>
  );
}
