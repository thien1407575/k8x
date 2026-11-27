/**
 * CS-48 — pure kind blocks for the Inspector Overview (design.md §2).
 * Types are FROZEN by `kindBlocks.test.ts` / `kindBlocks.storage.test.ts`.
 * 48-1 implements RBAC, Ingress and Certificate; 48-2/48-3 fill the other kinds.
 *
 * Gated on kind AND apiVersion (a CRD merely named `Role` gets nothing). Safe readers only,
 * every cluster string sanitized and capped, hostile shapes never throw. `now` is injected:
 * this module never reads a clock.
 */
import { sanitizeStripped } from "./objectSections";

export type BlockTone = "ok" | "warn" | "err" | "info" | "muted";
export type ResourceLink = { gvr: string; namespace: string | null; name: string };
export type BlockChip = { text: string; write?: boolean; tone?: BlockTone };
export type BlockCell = {
  text?: string;
  mono?: boolean;
  tone?: BlockTone;
  chips?: readonly BlockChip[];
  link?: ResourceLink;
};
export type KindBlock = {
  id: string;
  title: string;
  hint?: string;
  banner?: { tone: "warn" | "err"; title: string; text: string };
  kv?: readonly { label: string; cell: BlockCell }[];
  table?: { columns: readonly string[]; rows: readonly (readonly BlockCell[])[]; empty?: string };
  progress?: { percent: number; tone: BlockTone };
};
export type BlockCtx = { namespace: string | null; now: number };

const CELL_MAX = 512;
const CHIP_MAX = 128;
const ROWS_MAX = 200;
const CHIPS_MAX = 20;
const DAY_MS = 86_400_000;
const EXPIRY_WARN_DAYS = 14;

const RBAC = "rbac.authorization.k8s.io/v1";
const NETWORKING = "networking.k8s.io/v1";
const CERT_MANAGER = "cert-manager.io/v1";

type Rec = Record<string, unknown>;

function rec(v: unknown): Rec | null {
  return typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Rec) : null;
}
function arr(v: unknown): unknown[] {
  return Array.isArray(v) ? v : [];
}
function str(v: unknown): string | null {
  return typeof v === "string" ? v : null;
}

/** Sanitized, capped text; `null` for a non-string or an empty result. */
function txt(v: unknown, max: number = CELL_MAX): string | null {
  const s = str(v);
  if (s === null) return null;
  const clean = sanitizeStripped(s);
  if (clean === "") return null;
  return clean.length > max ? clean.slice(0, max) : clean;
}

function strings(v: unknown, max: number = CHIP_MAX): string[] {
  const out: string[] = [];
  for (const x of arr(v)) {
    const t = txt(x, max);
    if (t !== null) out.push(t);
  }
  return out;
}

/** Chips with the per-cell cap: extra entries collapse into one `+N` chip. */
function capChips(chips: readonly BlockChip[]): BlockChip[] {
  if (chips.length <= CHIPS_MAX) return [...chips];
  return [...chips.slice(0, CHIPS_MAX), { text: `+${chips.length - CHIPS_MAX}`, tone: "muted" }];
}

function plural(n: number, one: string, many: string): string {
  return `${n} ${n === 1 ? one : many}`;
}

/** Row cap: 200 rows per block; the extra count rides the hint. */
function capRows<T>(rows: readonly T[]): { rows: T[]; more: number } {
  return rows.length <= ROWS_MAX
    ? { rows: [...rows], more: 0 }
    : { rows: rows.slice(0, ROWS_MAX), more: rows.length - ROWS_MAX };
}

const hintOf = (count: string, more: number): string => (more > 0 ? `${count} · +${more} more` : count);

// ---------------------------------------------------------------- RBAC

const WRITE_VERBS: ReadonlySet<string> = new Set([
  "create",
  "update",
  "patch",
  "delete",
  "deletecollection",
  "escalate",
  "bind",
  "impersonate",
  "*",
]);

function rulesBlock(doc: Rec): KindBlock {
  const all = arr(doc.rules).flatMap((r) => {
    const rule = rec(r);
    return rule === null ? [] : [rule];
  });
  const { rows: shown, more } = capRows(all);
  const rows = shown.map((rule): BlockCell[] => {
    const groups = arr(rule.apiGroups).flatMap((g) => (typeof g === "string" ? [txt(g, CHIP_MAX) ?? "core"] : []));
    const resources: BlockChip[] = strings(rule.resources).map((text) => ({ text }));
    for (const n of strings(rule.resourceNames)) resources.push({ text: `name:${n}`, tone: "muted" });
    const targets = resources.length > 0 ? resources : strings(rule.nonResourceURLs).map((text) => ({ text }));
    const verbs: BlockChip[] = strings(rule.verbs).map((text) => ({ text, write: WRITE_VERBS.has(text) }));
    return [
      { text: groups.length > 0 ? groups.join(", ") : "core", mono: true },
      { chips: capChips(targets) },
      { chips: capChips(verbs) },
    ];
  });
  return {
    id: "rules",
    title: "Rules",
    hint: hintOf(plural(all.length, "rule", "rules"), more),
    table: { columns: ["API group", "Resources", "Verbs"], rows, empty: "No rules." },
  };
}

function bindingBlocks(doc: Rec, ctx: BlockCtx): KindBlock[] {
  const ref = rec(doc.roleRef) ?? {};
  const refKind = txt(ref.kind);
  const refName = txt(ref.name);
  let link: ResourceLink | undefined;
  if (refName !== null && refKind === "ClusterRole") {
    link = { gvr: `${RBAC}/clusterroles`, namespace: null, name: refName };
  } else if (refName !== null && refKind === "Role" && ctx.namespace !== null) {
    link = { gvr: `${RBAC}/roles`, namespace: ctx.namespace, name: refName };
  }
  const roleref: KindBlock = {
    id: "roleref",
    title: "Role reference",
    kv: [
      { label: "Kind", cell: { text: refKind ?? "—" } },
      { label: "Name", cell: { text: refName ?? "—", mono: true, ...(link !== undefined ? { link } : {}) } },
      { label: "API group", cell: { text: txt(ref.apiGroup) ?? "—", mono: true } },
    ],
  };

  const all = arr(doc.subjects).flatMap((s) => {
    const subject = rec(s);
    return subject === null ? [] : [subject];
  });
  const { rows: shown, more } = capRows(all);
  const rows = shown.map((s): BlockCell[] => {
    const kind = txt(s.kind);
    const name = txt(s.name);
    const ns = txt(s.namespace);
    const saNs = ns ?? ctx.namespace;
    const nameCell: BlockCell =
      kind === "ServiceAccount" && name !== null && saNs !== null
        ? { text: name, mono: true, link: { gvr: "v1/serviceaccounts", namespace: saNs, name } }
        : { text: name ?? "—", mono: true };
    return [{ text: kind ?? "—" }, nameCell, { text: ns ?? "—", mono: true }];
  });
  const subjects: KindBlock = {
    id: "subjects",
    title: "Subjects",
    hint: hintOf(plural(all.length, "subject", "subjects"), more),
    table: { columns: ["Kind", "Name", "Namespace"], rows, empty: "No subjects." },
  };
  return [roleref, subjects];
}

// ---------------------------------------------------------------- Ingress

function backendCell(backend: unknown, ctx: BlockCtx): BlockCell {
  const b = rec(backend);
  if (b === null) return { text: "—" };
  const svc = rec(b.service);
  if (svc !== null) {
    const name = txt(svc.name);
    if (name === null) return { text: "—" };
    const port = rec(svc.port) ?? {};
    const portText = typeof port.number === "number" && Number.isFinite(port.number) ? String(port.number) : txt(port.name, CHIP_MAX);
    const text = portText === null ? name : `${name}:${portText}`;
    return {
      text,
      mono: true,
      ...(ctx.namespace !== null ? { link: { gvr: "v1/services", namespace: ctx.namespace, name } } : {}),
    };
  }
  const res = rec(b.resource);
  if (res !== null) {
    const kind = txt(res.kind, CHIP_MAX);
    const name = txt(res.name, CHIP_MAX);
    return { text: [kind, name].filter((x): x is string => x !== null).join("/") || "—", mono: true };
  }
  return { text: "—" };
}

function ingressBlocks(doc: Rec, ctx: BlockCtx): KindBlock[] {
  const spec = rec(doc.spec) ?? {};
  const status = rec(doc.status) ?? {};
  const addresses = arr(rec(status.loadBalancer)?.ingress).flatMap((i) => {
    const e = rec(i);
    const a = e === null ? null : (txt(e.ip, CHIP_MAX) ?? txt(e.hostname, CHIP_MAX));
    return a === null ? [] : [a];
  });
  const overview: KindBlock = {
    id: "ingress-overview",
    title: "Overview",
    kv: [
      { label: "Class", cell: { text: txt(spec.ingressClassName) ?? "—", mono: true } },
      { label: "Address", cell: { text: addresses.length > 0 ? addresses.join(", ") : "—", mono: true } },
    ],
  };

  const all: BlockCell[][] = [];
  for (const r of arr(spec.rules)) {
    const rule = rec(r);
    if (rule === null) continue;
    const host = txt(rule.host) ?? "*";
    for (const p of arr(rec(rule.http)?.paths)) {
      const path = rec(p);
      if (path === null) continue;
      const pathType = txt(path.pathType, CHIP_MAX);
      all.push([
        { text: host, mono: true },
        { text: txt(path.path) ?? "/", mono: true, ...(pathType !== null ? { chips: [{ text: pathType }] } : {}) },
        backendCell(path.backend, ctx),
      ]);
    }
  }
  if (rec(spec.defaultBackend) !== null) {
    all.push([{ text: "*", mono: true }, { text: "(default)", mono: true }, backendCell(spec.defaultBackend, ctx)]);
  }
  const { rows, more } = capRows(all);
  const rules: KindBlock = {
    id: "ingress-rules",
    title: "Rules",
    hint: hintOf(plural(all.length, "rule", "rules"), more),
    table: { columns: ["Host", "Path", "Backend"], rows, empty: "No rules." },
  };

  const blocks = [overview, rules];
  const tlsAll = arr(spec.tls).flatMap((t) => {
    const e = rec(t);
    return e === null ? [] : [e];
  });
  if (tlsAll.length > 0) {
    const { rows: tlsShown, more: tlsMore } = capRows(tlsAll);
    blocks.push({
      id: "tls",
      title: "TLS",
      hint: hintOf(plural(tlsAll.length, "entry", "entries"), tlsMore),
      table: {
        columns: ["Hosts", "Secret"],
        rows: tlsShown.map((e): BlockCell[] => {
          const secret = txt(e.secretName);
          return [
            { chips: capChips(strings(e.hosts).map((text) => ({ text }))) },
            secret === null
              ? { text: "—" }
              : {
                  text: secret,
                  mono: true,
                  ...(ctx.namespace !== null ? { link: { gvr: "v1/secrets", namespace: ctx.namespace, name: secret } } : {}),
                },
          ];
        }),
      },
    });
  }
  return blocks;
}

// ---------------------------------------------------------------- Certificate

type ReadyState = { status: string; reason: string | null; message: string | null } | null;

function readyOf(doc: Rec): ReadyState {
  const conditions = arr(rec(doc.status)?.conditions);
  for (const c of conditions) {
    const cond = rec(c);
    if (cond === null || cond.type !== "Ready") continue;
    return { status: txt(cond.status, CHIP_MAX) ?? "Unknown", reason: txt(cond.reason, CHIP_MAX), message: txt(cond.message) };
  }
  return null;
}

function timeOf(v: unknown): number | null {
  const s = str(v);
  if (s === null) return null;
  const ms = Date.parse(s);
  return Number.isFinite(ms) ? ms : null;
}

const dateText = (ms: number): string => new Date(ms).toISOString().slice(0, 10);

function expiryTone(daysLeft: number): BlockTone {
  if (daysLeft <= 0) return "err";
  if (daysLeft <= EXPIRY_WARN_DAYS) return "warn";
  return "ok";
}

function certBlocks(doc: Rec, ctx: BlockCtx): KindBlock[] {
  const spec = rec(doc.spec) ?? {};
  const status = rec(doc.status) ?? {};
  const ready = readyOf(doc);
  const readyTone: BlockTone = ready === null ? "warn" : ready.status === "True" ? "ok" : ready.status === "False" ? "err" : "warn";

  const issuer = rec(spec.issuerRef);
  const issuerName = txt(issuer?.name);
  const issuerKind = txt(issuer?.kind) ?? "Issuer";
  const issuerGroup = txt(issuer?.group);
  let issuerLink: ResourceLink | undefined;
  if (issuerName !== null && (issuerGroup === null || issuerGroup === "cert-manager.io")) {
    if (issuerKind === "ClusterIssuer") {
      issuerLink = { gvr: `${CERT_MANAGER}/clusterissuers`, namespace: null, name: issuerName };
    } else if (issuerKind === "Issuer" && ctx.namespace !== null) {
      issuerLink = { gvr: `${CERT_MANAGER}/issuers`, namespace: ctx.namespace, name: issuerName };
    }
  }
  const secretName = txt(spec.secretName);

  const overview: KindBlock = {
    id: "cert-overview",
    title: "Overview",
    ...(ready !== null && ready.status !== "True"
      ? { banner: { tone: "err" as const, title: `Not ready: ${ready.reason ?? ready.status}`, text: ready.message ?? "" } }
      : {}),
    kv: [
      { label: "Ready", cell: { text: ready?.status ?? "Unknown", tone: readyTone } },
      {
        label: "Issuer",
        cell: {
          text: issuerName === null ? "—" : issuerName,
          mono: true,
          ...(issuerLink !== undefined ? { link: issuerLink } : {}),
        },
      },
      {
        label: "Secret",
        cell: {
          text: secretName ?? "—",
          mono: true,
          ...(secretName !== null && ctx.namespace !== null
            ? { link: { gvr: "v1/secrets", namespace: ctx.namespace, name: secretName } }
            : {}),
        },
      },
      { label: "DNS names", cell: { chips: capChips(strings(spec.dnsNames).map((text) => ({ text }))) } },
    ],
  };

  const notBefore = timeOf(status.notBefore);
  const notAfter = timeOf(status.notAfter);
  const renewal = timeOf(status.renewalTime);
  const validity: KindBlock = { id: "cert-validity", title: "Validity", kv: [] };
  const kv: { label: string; cell: BlockCell }[] = [];
  kv.push({ label: "Not before", cell: { text: notBefore === null ? "—" : dateText(notBefore), mono: true } });
  if (notAfter === null) {
    kv.push({ label: "Not after", cell: { text: "—", mono: true } });
  } else {
    const diff = (notAfter - ctx.now) / DAY_MS;
    const tone = expiryTone(diff);
    const n = Math.floor(Math.abs(diff));
    const rel = diff <= 0 ? `expired ${plural(n, "day", "days")} ago` : `in ${plural(n, "day", "days")}`;
    kv.push({ label: "Not after", cell: { text: `${dateText(notAfter)} · ${rel}`, mono: true, tone } });
    if (notBefore !== null && notAfter > notBefore) {
      const percent = Math.min(100, Math.max(0, ((ctx.now - notBefore) / (notAfter - notBefore)) * 100));
      validity.progress = { percent, tone };
    }
  }
  if (renewal === null) {
    kv.push({ label: "Renewal", cell: { text: "—", mono: true } });
  } else {
    const diff = (renewal - ctx.now) / DAY_MS;
    const n = Math.floor(Math.abs(diff));
    const rel = diff < 0 ? `overdue ${n}d` : `in ${n}d`;
    kv.push({ label: "Renewal", cell: { text: `${dateText(renewal)} · ${rel}`, mono: true, ...(diff < 0 ? { tone: "warn" as const } : {}) } });
  }
  validity.kv = kv;
  return [overview, validity];
}

// ---------------------------------------------------------------- Storage + ServiceAccount (48-2)

const STORAGE_V1 = "storage.k8s.io/v1";
const DEFAULT_SC_ANNOTATION = "storageclass.kubernetes.io/is-default-class";

const dash = (s: string | null): string => s ?? "—";

function scLink(name: string | null): ResourceLink | undefined {
  return name === null ? undefined : { gvr: `${STORAGE_V1}/storageclasses`, namespace: null, name };
}

function accessModesCell(spec: Rec): BlockCell {
  return { chips: capChips(strings(spec.accessModes).map((text) => ({ text }))) };
}

function pvcBlocks(doc: Rec): KindBlock[] {
  const spec = rec(doc.spec) ?? {};
  const status = rec(doc.status) ?? {};
  const volume = txt(spec.volumeName);
  const sc = txt(spec.storageClassName);
  const capacity = txt(rec(status.capacity)?.storage, CHIP_MAX) ?? txt(rec(rec(spec.resources)?.requests)?.storage, CHIP_MAX);
  const scL = scLink(sc);
  return [
    {
      id: "pvc-binding",
      title: "Binding",
      kv: [
        {
          label: "Volume",
          cell: { text: dash(volume), mono: true, ...(volume !== null ? { link: { gvr: "v1/persistentvolumes", namespace: null, name: volume } } : {}) },
        },
        { label: "StorageClass", cell: { text: dash(sc), mono: true, ...(scL !== undefined ? { link: scL } : {}) } },
        { label: "Access modes", cell: accessModesCell(spec) },
        { label: "Capacity", cell: { text: dash(capacity), mono: true } },
      ],
    },
  ];
}

function pvBlocks(doc: Rec): KindBlock[] {
  const spec = rec(doc.spec) ?? {};
  const claim = rec(spec.claimRef);
  const claimName = txt(claim?.name);
  const claimNs = txt(claim?.namespace);
  const claimText = claimName === null ? "—" : claimNs === null ? claimName : `${claimNs}/${claimName}`;
  const sc = txt(spec.storageClassName);
  const scL = scLink(sc);
  return [
    {
      id: "pv-binding",
      title: "Binding",
      kv: [
        {
          label: "Claim",
          cell: {
            text: claimText,
            mono: true,
            ...(claimName !== null && claimNs !== null
              ? { link: { gvr: "v1/persistentvolumeclaims", namespace: claimNs, name: claimName } }
              : {}),
          },
        },
        { label: "StorageClass", cell: { text: dash(sc), mono: true, ...(scL !== undefined ? { link: scL } : {}) } },
        { label: "Reclaim policy", cell: { text: dash(txt(spec.persistentVolumeReclaimPolicy, CHIP_MAX)) } },
        { label: "Capacity", cell: { text: dash(txt(rec(spec.capacity)?.storage, CHIP_MAX)), mono: true } },
        { label: "Access modes", cell: accessModesCell(spec) },
      ],
    },
  ];
}

function scBlocks(doc: Rec): KindBlock[] {
  const annotations = rec(rec(doc.metadata)?.annotations);
  const isDefault = annotations !== null && annotations[DEFAULT_SC_ANNOTATION] === "true";
  const kv: { label: string; cell: BlockCell }[] = [];
  if (isDefault) kv.push({ label: "Default", cell: { chips: [{ text: "default", tone: "info" }] } });
  kv.push(
    { label: "Provisioner", cell: { text: dash(txt(doc.provisioner)), mono: true } },
    { label: "Reclaim policy", cell: { text: dash(txt(doc.reclaimPolicy, CHIP_MAX)) } },
    { label: "Binding mode", cell: { text: dash(txt(doc.volumeBindingMode, CHIP_MAX)) } },
    { label: "Expansion", cell: { text: doc.allowVolumeExpansion === true ? "Allowed" : "Not allowed" } },
  );
  return [{ id: "sc-overview", title: "Overview", kv }];
}

function saBlocks(doc: Rec, ctx: BlockCtx): KindBlock[] {
  const rows: BlockCell[][] = [];
  const add = (kind: string, list: unknown): void => {
    for (const e of arr(list)) {
      const name = txt(rec(e)?.name);
      if (name === null) continue;
      rows.push([
        { text: kind },
        { text: name, mono: true, ...(ctx.namespace !== null ? { link: { gvr: "v1/secrets", namespace: ctx.namespace, name } } : {}) },
      ]);
    }
  };
  add("Secret", doc.secrets);
  add("Image pull secret", doc.imagePullSecrets);
  const { rows: shown, more } = capRows(rows);
  return [
    {
      id: "sa-secrets",
      title: "Secrets",
      hint: hintOf(plural(rows.length, "secret", "secrets"), more),
      table: { columns: ["Kind", "Name"], rows: shown, empty: "No secrets." },
    },
  ];
}

// ---------------------------------------------------------------- Node + Event (48-3)

function nodeBlocks(doc: Rec): KindBlock[] {
  if (rec(doc.spec)?.unschedulable !== true) return [];
  return [
    {
      id: "node-scheduling",
      title: "Scheduling",
      banner: { tone: "warn", title: "Scheduling disabled", text: "This node is cordoned: no new pods are scheduled on it." },
    },
  ];
}

/** involvedObject kind → [apiVersion-gvr prefix, resource, namespaced]. */
const EVENT_KINDS: Readonly<Record<string, readonly [string, string, boolean]>> = {
  Pod: ["v1", "pods", true],
  Node: ["v1", "nodes", false],
  Service: ["v1", "services", true],
  ConfigMap: ["v1", "configmaps", true],
  Secret: ["v1", "secrets", true],
  PersistentVolumeClaim: ["v1", "persistentvolumeclaims", true],
  PersistentVolume: ["v1", "persistentvolumes", false],
  ServiceAccount: ["v1", "serviceaccounts", true],
  Namespace: ["v1", "namespaces", false],
  Deployment: ["apps/v1", "deployments", true],
  StatefulSet: ["apps/v1", "statefulsets", true],
  DaemonSet: ["apps/v1", "daemonsets", true],
  ReplicaSet: ["apps/v1", "replicasets", true],
  Job: ["batch/v1", "jobs", true],
  CronJob: ["batch/v1", "cronjobs", true],
  Ingress: ["networking.k8s.io/v1", "ingresses", true],
  Certificate: ["cert-manager.io/v1", "certificates", true],
};

function eventBlocks(doc: Rec, ctx: BlockCtx): KindBlock[] {
  const obj = rec(doc.involvedObject) ?? {};
  const kind = txt(obj.kind, CHIP_MAX);
  const name = txt(obj.name);
  const text = kind !== null && name !== null ? `${kind} ${name}` : (name ?? kind ?? "—");
  const known = kind !== null ? EVENT_KINDS[kind] : undefined;
  let link: ResourceLink | undefined;
  if (known !== undefined && name !== null) {
    const [prefix, resource, namespaced] = known;
    const apiVersion = txt(obj.apiVersion, CHIP_MAX);
    // An explicit apiVersion on the reference must agree with the table; otherwise stay text.
    if (apiVersion === null || apiVersion === prefix) {
      const namespace = namespaced ? (txt(obj.namespace, CHIP_MAX) ?? ctx.namespace) : null;
      if (!namespaced || namespace !== null) link = { gvr: `${prefix}/${resource}`, namespace, name };
    }
  }
  return [
    {
      id: "event-object",
      title: "Object",
      kv: [{ label: "Object", cell: { text, mono: true, ...(link !== undefined ? { link } : {}) } }],
    },
  ];
}

// ---------------------------------------------------------------- public API

export function kindBlocksOf(kind: string, apiVersion: string, doc: Rec, ctx: BlockCtx): KindBlock[] {
  if (apiVersion === "v1") {
    if (kind === "Node") return nodeBlocks(doc);
    if (kind === "Event") return eventBlocks(doc, ctx);
    if (kind === "PersistentVolumeClaim") return pvcBlocks(doc);
    if (kind === "PersistentVolume") return pvBlocks(doc);
    if (kind === "ServiceAccount") return saBlocks(doc, ctx);
    return [];
  }
  if (apiVersion === STORAGE_V1 && kind === "StorageClass") return scBlocks(doc);
  if (apiVersion === RBAC) {
    if (kind === "Role" || kind === "ClusterRole") return [rulesBlock(doc)];
    if (kind === "RoleBinding" || kind === "ClusterRoleBinding") return bindingBlocks(doc, ctx);
    return [];
  }
  if (apiVersion === NETWORKING && kind === "Ingress") return ingressBlocks(doc, ctx);
  if (apiVersion === CERT_MANAGER && kind === "Certificate") return certBlocks(doc, ctx);
  return [];
}

/** 48-3: Node health badge — Ready ok, Cordoned warn (`spec.unschedulable`), NotReady err. */
export function nodeBadgeOf(doc: Rec): { tone: BlockTone; text: string } | null {
  const ready = readyOf(doc);
  if (ready === null) return null;
  if (ready.status !== "True") return { tone: "err", text: "NotReady" };
  if (rec(doc.spec)?.unschedulable === true) return { tone: "warn", text: "Cordoned" };
  return { tone: "ok", text: "Ready" };
}

export function certBadgeOf(doc: Rec, now: number): { tone: BlockTone; text: string } | null {
  const ready = readyOf(doc);
  if (ready === null) return null;
  if (ready.status === "False") return { tone: "err", text: "Not ready" };
  if (ready.status !== "True") return { tone: "warn", text: "Unknown" };
  const notAfter = timeOf(rec(doc.status)?.notAfter);
  if (notAfter !== null && (notAfter - now) / DAY_MS <= EXPIRY_WARN_DAYS) return { tone: "warn", text: "Expiring" };
  return { tone: "ok", text: "Ready" };
}
