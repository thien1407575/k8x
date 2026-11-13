/**
 * Titlebar breadcrumb model `cluster ▸ namespace ▸ kind ▸ name` (CS-16b,
 * ui-shell §5.1 UXR-27 "breadcrumb editable at every level"). Pure.
 * Frozen contract: openspec/changes/cs-16b-resource-goto/design.md §breadcrumb.ts.
 *
 * `breadcrumbOf(activity, windowContext)` — `activity` = the ACTIVE tab of
 * the MAIN zone (App), `windowContext` = the window's connected context.
 * Every crumb carries a registry request the breadcrumb dispatches with
 * source `menu` (a user surface). No request names a cluster: the cluster
 * crumb only OPENS the context picker (`workbench.switchContext {}` →
 * palette `:ctx `) — choosing a context is the user's palette action
 * (DECISIONS #34: `switchContext` stays `agentAllowed: false`).
 *
 * - `windowContext === null` → `[]`.
 * - cluster crumb (always first): text = `windowContext`, request
 *   `workbench.switchContext {}`.
 * - `activity === null`, or `activity.clusterId !== windowContext` (stale
 *   tab), or a kind other than below → only the cluster crumb.
 * - namespace text: `all namespaces` for `"*"`, else the namespace.
 * - `workloads` → + namespace (`workbench.switchNamespace {}`) + kind
 *   `pods` (`workbench.showPalette {text: "", namespace}`).
 * - `resources` with a valid gvr target (`parseGvrKey`) → + namespace
 *   (`workbench.showPalette {text: ":ns ", gvr: target}` — choosing a
 *   namespace reopens THE SAME KIND there) + kind = the resource segment
 *   (`workbench.showPalette {text: "", namespace}` — choosing a kind keeps
 *   the namespace). Invalid target → only the cluster crumb.
 * - `inspector` / `logs` with a `pod/<name>` target → + namespace
 *   (`workbench.switchNamespace {}`) + kind `pods` (as workloads) + name =
 *   the pod (`workbench.showPalette {text: ":pods -n <namespace> "}` —
 *   object search among that namespace's pods).
 * Texts are cluster data — the component renders them as text only.
 */
import { parseGvrKey } from "../discovery/kinds";
import type { Activity } from "../shell/activity";
import type { PaletteRequest } from "./palette";

export type CrumbLevel = "cluster" | "namespace" | "kind" | "name";

export type Crumb = { level: CrumbLevel; text: string; request: PaletteRequest };

export function breadcrumbOf(activity: Activity | null, windowContext: string | null): Crumb[] {
  if (windowContext === null) return [];
  const crumbs: Crumb[] = [
    { level: "cluster", text: windowContext, request: { id: "workbench.switchContext", args: {} } },
  ];
  if (activity === null || activity.clusterId !== windowContext) return crumbs;
  const nsText = activity.namespace === "*" ? "all namespaces" : activity.namespace;
  const kindCrumb = (): Crumb => ({
    level: "kind",
    text: "pods",
    request: { id: "workbench.showPalette", args: { text: "", namespace: activity.namespace } },
  });
  if (activity.kind === "workloads") {
    crumbs.push({ level: "namespace", text: nsText, request: { id: "workbench.switchNamespace", args: {} } });
    crumbs.push(kindCrumb());
    return crumbs;
  }
  if (activity.kind === "resources") {
    const gvr = parseGvrKey(activity.target);
    if (gvr === null) return crumbs;
    crumbs.push({
      level: "namespace",
      text: nsText,
      request: { id: "workbench.showPalette", args: { text: ":ns ", gvr: activity.target } },
    });
    crumbs.push({
      level: "kind",
      text: gvr.resource,
      request: { id: "workbench.showPalette", args: { text: "", namespace: activity.namespace } },
    });
    return crumbs;
  }
  if ((activity.kind === "inspector" || activity.kind === "logs") && activity.target.startsWith("pod/")) {
    crumbs.push({ level: "namespace", text: nsText, request: { id: "workbench.switchNamespace", args: {} } });
    crumbs.push(kindCrumb());
    crumbs.push({
      level: "name",
      text: activity.target.slice("pod/".length),
      request: { id: "workbench.showPalette", args: { text: `:pods -n ${activity.namespace} ` } },
    });
  }
  return crumbs;
}
