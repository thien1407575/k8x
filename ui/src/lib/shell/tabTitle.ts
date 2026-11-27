/**
 * CS-26 two-line tab title model (openspec/changes/cs-26-kind-colors/design.md
 * section "Frozen interfaces", R-26-1/R-26-2). Pure: no React, no IPC. Frozen by
 * `tabTitle.test.ts`. `activityTitle` (the single-line title used for `title`
 * and aria-labels) is NOT changed.
 *
 * Small line = kind short name (R-26-2); main line = object name / namespace /
 * pod name for logs / tool label (OQ-26-4); colour = the sidebar group of the
 * kind, neutral for tool tabs (R-26-1).
 */
import { ALL_NAMESPACES, type Activity } from "./activity";
import { kindMetaOfGvr, toolKindMeta } from "../nav/kindMeta";
import { parseExecTarget } from "../terminal/podExec";
import { kindTitle } from "../nav/kindTitle";

export type TabTitleParts = {
  /** Small upper line: short kind (`deploy`, `svc`, `logs`, `term`, `app`). */
  kindShort: string;
  /** Main line: the resource name, or namespace for list tabs; full text, CSS truncates. */
  name: string;
  /** CSS custom property of the group colour (`--color-group-<id>`, or
   *  `--color-group-neutral` for tool tabs). A logs tab of a pod uses the
   *  `workloads` group colour (R-26-1). */
  colorVar: string;
};

/** The gvr of the pods view (`workloads` kind, `pod/<name>` inspector/logs targets). */
const PODS_GVR = "v1/pods";
const POD_PREFIX = "pod/";
const OBJ_PREFIX = "obj/";

function namespaceName(namespace: string): string {
  return namespace === ALL_NAMESPACES ? "all namespaces" : namespace;
}

/**
 * CS-43 (design §3): `opts.namespaced === false` marks a cluster-scoped list
 * tab; its main line is the kind label, never a namespace. Omitted or `true`
 * → unchanged.
 */
export function tabTitleParts(activity: Activity, opts?: { namespaced: boolean }): TabTitleParts {
  switch (activity.kind) {
    case "workloads": {
      const meta = kindMetaOfGvr(PODS_GVR);
      return { kindShort: meta.short, name: namespaceName(activity.namespace), colorVar: meta.colorVar };
    }
    case "resources": {
      const meta = kindMetaOfGvr(activity.target);
      // Unparseable target -> neutral meta with an empty short; stay readable.
      const kindShort = meta.short === "" ? "app" : meta.short;
      const name =
        opts?.namespaced === false && meta.label !== "" ? meta.label : namespaceName(activity.namespace);
      return { kindShort, name, colorVar: meta.colorVar };
    }
    case "inspector": {
      if (activity.target.startsWith(POD_PREFIX)) {
        const meta = kindMetaOfGvr(PODS_GVR);
        return { kindShort: meta.short, name: activity.target.slice(POD_PREFIX.length), colorVar: meta.colorVar };
      }
      if (activity.target.startsWith(OBJ_PREFIX)) {
        // `obj/<gvr>@<name>` — object names may contain `:` but never `@`.
        const at = activity.target.indexOf("@");
        if (at > OBJ_PREFIX.length) {
          const meta = kindMetaOfGvr(activity.target.slice(OBJ_PREFIX.length, at));
          const kindShort = meta.short === "" ? "app" : meta.short;
          return { kindShort, name: activity.target.slice(at + 1), colorVar: meta.colorVar };
        }
      }
      const meta = toolKindMeta(activity.kind);
      return { kindShort: meta.short, name: activity.target === "" ? meta.label : activity.target, colorVar: meta.colorVar };
    }
    case "logs": {
      if (activity.target.startsWith(POD_PREFIX)) {
        // A logs tab of a pod carries the workloads group colour (R-26-1).
        const meta = kindMetaOfGvr(PODS_GVR);
        return { kindShort: "logs", name: activity.target.slice(POD_PREFIX.length), colorVar: meta.colorVar };
      }
      const meta = toolKindMeta(activity.kind);
      return { kindShort: meta.short, name: activity.target === "" ? meta.label : activity.target, colorVar: meta.colorVar };
    }
    case "terminal": {
      const meta = toolKindMeta(activity.kind);
      const ns = namespaceName(activity.namespace);
      const t = activity.target;
      const exec = parseExecTarget(t);
      if (exec !== null) {
        return { kindShort: "exec", name: `${exec.pod}/${exec.container}`, colorVar: meta.colorVar };
      }
      // Display copy `<pod> · <container>[ · k]` (App renames duplicates).
      const parts = t.split(" · ");
      if (parts.length === 2 || (parts.length === 3 && /^\d+$/.test(parts[2]))) {
        const base = `${parts[0]}/${parts[1]}`;
        const name = parts.length === 3 ? `${base} (${parts[2]})` : base;
        return { kindShort: "exec", name, colorVar: meta.colorVar };
      }
      if (t === "") return { kindShort: meta.short, name: ns, colorVar: meta.colorVar };
      if (/^\d+$/.test(t)) return { kindShort: meta.short, name: `${ns} (${t})`, colorVar: meta.colorVar };
      return { kindShort: meta.short, name: t, colorVar: meta.colorVar };
    }
    case "helm": {
      // CS-53: main line = release name for `release/<ns>/<name>`, else the scope.
      const meta = toolKindMeta(activity.kind);
      const rel = activity.target.split("/");
      const name = rel.length === 3 && rel[0] === "release" && rel[2] !== "" ? rel[2] : namespaceName(activity.namespace);
      return { kindShort: "helm", name, colorVar: meta.colorVar };
    }
    default: {
      // Tool tabs: `term` for terminal, `app` for the rest; neutral colour.
      const meta = toolKindMeta(activity.kind);
      return { kindShort: meta.short, name: activity.target === "" ? meta.label : activity.target, colorVar: meta.colorVar };
    }
  }
}

/** Resource segment of a `group/version/resource` or `version/resource` gvr; null when unparseable. */
function resourceOfGvr(gvr: string): string | null {
  const parts = gvr.split("/");
  if (parts.length !== 2 && parts.length !== 3) return null;
  const resource = parts[parts.length - 1];
  return resource === "" ? null : resource;
}

function gvrKindLabel(gvr: string): string {
  const resource = resourceOfGvr(gvr);
  return resource === null ? "Resources" : kindTitle(null, resource);
}

/**
 * CS-44 (design section 10): full kind name for the tab's small line
 * (`Deployments`, `ConfigMaps`, `Pods`); tool tabs keep their label. Never
 * abbreviated. `tabTitleParts` is unchanged.
 */
export function tabKindLabel(activity: Activity): string {
  switch (activity.kind) {
    case "workloads":
      return kindTitle(null, "pods");
    case "resources":
      return gvrKindLabel(activity.target);
    case "inspector": {
      if (activity.target.startsWith(POD_PREFIX)) return kindTitle(null, "pods");
      if (activity.target.startsWith(OBJ_PREFIX)) {
        const at = activity.target.indexOf("@");
        if (at > OBJ_PREFIX.length) return gvrKindLabel(activity.target.slice(OBJ_PREFIX.length, at));
      }
      return toolKindMeta(activity.kind).label;
    }
    default:
      return toolKindMeta(activity.kind).label;
  }
}