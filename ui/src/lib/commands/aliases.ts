/**
 * CS-30 30-3 — k9s resource aliases (design.md §4; ui-ux.md §8 invariants).
 * Keys are lowercase letters only; values are canonical plurals; the jump
 * grammar's reserved heads (ctx/context/contexts/ns/namespace/namespaces)
 * are never shadowed; no value is itself a key (expansion is idempotent).
 * The CLI bar expands the head token before resolution; the palette's `:`
 * mode is unchanged until Q7 is ruled (tasks.md).
 */
export const K9S_ALIASES: Readonly<Record<string, string>> = {
  po: "pods",
  dp: "deployments",
  deploy: "deployments",
  sec: "secrets",
  ro: "roles",
  rb: "rolebindings",
  cr: "clusterroles",
  crb: "clusterrolebindings",
  ds: "daemonsets",
  sts: "statefulsets",
  rs: "replicasets",
  cj: "cronjobs",
  svc: "services",
  ep: "endpoints",
  ing: "ingresses",
  sa: "serviceaccounts",
  cm: "configmaps",
  pv: "persistentvolumes",
  pvc: "persistentvolumeclaims",
  sc: "storageclasses",
  no: "nodes",
  ev: "events",
  crd: "customresourcedefinitions",
  hpa: "horizontalpodautoscalers",
  pdb: "poddisruptionbudgets",
};

/** Lowercased token → canonical plural, else the token unchanged. */
export const expandAlias: (token: string) => string = (token) => {
  const key = token.toLowerCase();
  // Own-key lookup only — never a prototype key (constructor/__proto__/…).
  return Object.prototype.hasOwnProperty.call(K9S_ALIASES, key) ? K9S_ALIASES[key] : token;
};
