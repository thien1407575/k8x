/**
 * Titlebar breadcrumb model `namespace ▸ kind ▸ name` (CS-16b, ui-shell
 * §5.1 UXR-27 "breadcrumb editable at every level"; CS-27 R-27-b: the
 * cluster is shown ONCE, by the ClusterBanner button — never a crumb). Pure.
 * Frozen contract: openspec/changes/cs-16b-resource-goto/design.md
 * §breadcrumb.ts, amended by openspec/changes/cs-27-ns-sticky-breadcrumb/
 * design.md §Breadcrumb model.
 *
 * `breadcrumbOf(activity, windowContext)` — `activity` = the ACTIVE tab of
 * the MAIN zone (App), `windowContext` = the window's connected context.
 * Every crumb carries a registry request the breadcrumb dispatches with
 * source `menu` (a user surface). No request names a cluster (DECISIONS
 * #34); switching context is the banner's `workbench.switchContext {}`
 * (`agentAllowed: false`), not a crumb.
 *
 * - `windowContext === null` → `[]`.
 * - `activity === null`, or `activity.clusterId !== windowContext` (stale
 *   tab), or a kind other than below → `[]`.
 * - namespace text: `all namespaces` for `"*"`, else the namespace.
 * - `workloads` → namespace (`workbench.switchNamespace {}`) + kind
 *   `pods` (`workbench.showPalette {text: "", namespace}`).
 * - `resources` with a valid gvr target (`parseGvrKey`) → namespace
 *   (`workbench.showPalette {text: ":ns ", gvr: target}` — choosing a
 *   namespace reopens THE SAME KIND there) + kind = the resource segment
 *   (`workbench.showPalette {text: "", namespace}` — choosing a kind keeps
 *   the namespace). Invalid target → `[]`.
 * - `inspector` / `logs` with a `pod/<name>` target → namespace
 *   (`workbench.switchNamespace {}`) + kind `pods` (as workloads) + name =
 *   the pod (`workbench.showPalette {text: ":pods -n <namespace> "}` —
 *   object search among that namespace's pods).
 * Texts are cluster data — the component renders them as text only.
 */
import { parseGvrKey } from "../discovery/kinds";
import type { Activity } from "../shell/activity";
import type { PaletteRequest } from "./palette";

export type CrumbLevel = "namespace" | "kind" | "name";

export type Crumb = { level: CrumbLevel; text: string; request: PaletteRequest };

export function breadcrumbOf(activity: Activity | null, windowContext: string | null): Crumb[] {
  if (windowContext === null) return [];
  const crumbs: Crumb[] = [];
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
  if (activity.kind === "helm") {
    // CS-53 (design §3): namespace ▸ Helm releases [▸ release name].
    const palette: Crumb["request"] = { id: "workbench.showPalette", args: { text: "", namespace: activity.namespace } };
    crumbs.push({ level: "namespace", text: nsText, request: { id: "workbench.switchNamespace", args: {} } });
    crumbs.push({ level: "kind", text: "Helm releases", request: palette });
    const rel = activity.target.split("/");
    if (rel.length === 3 && rel[0] === "release" && rel[2] !== "") {
      crumbs.push({ level: "name", text: rel[2], request: palette });
    }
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
