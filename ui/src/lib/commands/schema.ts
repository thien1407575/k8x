/**
 * Command argument schemas (CS-16a, DECISIONS #33).
 *
 * A literal subset of JSON Schema so CS-20 can hand a descriptor's `args`
 * to MCP `inputSchema` unchanged: an object of string/boolean properties,
 * `required`, `additionalProperties: false`, `maxLength`/`minLength`,
 * `enum`, `pattern` (a RegExp source, anchored). No closures, no `$ref`.
 *
 * `validateArgs` treats `args` as UNTRUSTED (palette text today, an agent
 * tomorrow): own enumerable keys only, unknown keys rejected, `__proto__` /
 * `constructor` / `prototype` rejected, the returned value is a fresh
 * object holding only schema properties. Errors never echo a value or an
 * unknown key (path is `null` for those).
 * Frozen contract: openspec/changes/cs-16a-palette-registry/design.md.
 */

export type JsonValue =
  | null
  | boolean
  | number
  | string
  | readonly JsonValue[]
  | { readonly [key: string]: JsonValue };

export type StringSchema = {
  type: "string";
  maxLength: number;
  minLength?: number;
  enum?: readonly string[];
  /** RegExp source, matched with `new RegExp(pattern, "u")`; must be anchored. */
  pattern?: string;
  description?: string;
};

export type BooleanSchema = { type: "boolean"; description?: string };

export type PropSchema = StringSchema | BooleanSchema;

export type ArgsSchema = {
  type: "object";
  properties: Readonly<Record<string, PropSchema>>;
  required: readonly string[];
  additionalProperties: false;
};

/** Validated arguments: only schema properties, only string/boolean values. */
export type CommandArgs = Readonly<Record<string, string | boolean>>;

export type ArgsErrorReason =
  | "notObject"
  | "forbiddenKey"
  | "unknownProperty"
  | "missing"
  | "type"
  | "tooShort"
  | "tooLong"
  | "enum"
  | "pattern";

export type ArgsError = {
  /** Schema property name; `null` for not-an-object / unknown / forbidden keys. */
  path: string | null;
  reason: ArgsErrorReason;
};

export type ArgsValidation = { ok: true; value: CommandArgs } | { ok: false; error: ArgsError };

/** Keys rejected anywhere in an args object (prototype pollution). */
export const FORBIDDEN_ARG_KEYS: readonly string[] = ["__proto__", "constructor", "prototype"];

/** DNS-1123 label (namespace), ≤ 63. */
export const DNS1123_LABEL_PATTERN = "^[a-z0-9]([-a-z0-9]*[a-z0-9])?$";
/** Namespace argument: a DNS-1123 label or the all-namespaces sentinel `*`. */
export const NAMESPACE_ARG_PATTERN = "^(\\*|[a-z0-9]([-a-z0-9]*[a-z0-9])?)$";
/** DNS-1123 subdomain (object name), ≤ 253. */
export const DNS1123_SUBDOMAIN_PATTERN =
  "^[a-z0-9]([-a-z0-9]*[a-z0-9])?(\\.[a-z0-9]([-a-z0-9]*[a-z0-9])?)*$";
/**
 * Object name to SELECT in a listed table (CS-16b `view.showResource
 * {select}`): any text without `/` or C0/C1 control characters (≤ 253 via
 * `maxLength`) — RBAC names like `system:controller:x` are valid objects.
 * Only ever compared with listed row names, never put into a request path.
 */
export const OBJECT_NAME_PATTERN = "^[^/\\u0000-\\u001f\\u007f-\\u009f]+$";
/** Kubeconfig context name: any text without C0/C1 control characters. */
export const CONTEXT_NAME_PATTERN = "^[^\\u0000-\\u001f\\u007f-\\u009f]+$";
/** `gvrKey` shape (`v1/pods`, `apps/v1/deployments`); handlers re-check with `parseGvrKey`. */
export const GVR_KEY_PATTERN = "^([a-z0-9]([-a-z0-9.]*[a-z0-9])?/)?[a-z0-9]+/[a-z0-9]([-a-z0-9]*[a-z0-9])?$";
/** Free palette text: no C0/C1 control characters (may be empty). */
export const PALETTE_TEXT_PATTERN = "^[^\\u0000-\\u001f\\u007f-\\u009f]*$";

export const EMPTY_ARGS: ArgsSchema = {
  type: "object",
  properties: {},
  required: [],
  additionalProperties: false,
};

/**
 * Validate untrusted `args` against `schema`. `undefined` is treated as `{}`.
 * Order of checks (first failure wins): not a plain object (`null`, array,
 * non-object, or prototype other than `Object.prototype`/`null`) →
 * `notObject`; any own key in `FORBIDDEN_ARG_KEYS` → `forbiddenKey`; any own
 * key not in `properties` → `unknownProperty`; then each property in
 * `properties` order: required but absent → `missing`; wrong JS type →
 * `type`; string length (UTF-16 units) `< minLength` → `tooShort`,
 * `> maxLength` → `tooLong`; not in `enum` → `enum`; `pattern` mismatch →
 * `pattern`. Absent optional properties are omitted from `value`.
 */
export function validateArgs(schema: ArgsSchema, args: unknown): ArgsValidation {
  const input = args === undefined ? {} : args;
  // Plain object only: prototype must be Object.prototype or null.
  if (typeof input !== "object" || input === null || Array.isArray(input)) {
    return { ok: false, error: { path: null, reason: "notObject" } };
  }
  const proto = Object.getPrototypeOf(input) as unknown;
  if (proto !== Object.prototype && proto !== null) {
    return { ok: false, error: { path: null, reason: "notObject" } };
  }
  const record = input as Record<string, unknown>;
  const ownKeys = Object.keys(record);
  // Forbidden keys anywhere (prototype pollution) — never echo the key.
  for (const key of ownKeys) {
    if (FORBIDDEN_ARG_KEYS.includes(key)) {
      return { ok: false, error: { path: null, reason: "forbiddenKey" } };
    }
  }
  // Unknown keys (additionalProperties: false) — never echo the key.
  for (const key of ownKeys) {
    if (!Object.hasOwn(schema.properties, key)) {
      return { ok: false, error: { path: null, reason: "unknownProperty" } };
    }
  }
  const value: Record<string, string | boolean> = {};
  // Property order = schema declaration order; first failure wins.
  for (const name of Object.keys(schema.properties)) {
    const prop = schema.properties[name];
    if (!Object.hasOwn(record, name)) {
      if (schema.required.includes(name)) {
        return { ok: false, error: { path: name, reason: "missing" } };
      }
      continue; // absent optional properties are omitted
    }
    const raw = record[name];
    if (prop.type === "string") {
      if (typeof raw !== "string") return { ok: false, error: { path: name, reason: "type" } };
      if (raw.length < (prop.minLength ?? 0)) {
        return { ok: false, error: { path: name, reason: "tooShort" } };
      }
      if (raw.length > prop.maxLength) {
        return { ok: false, error: { path: name, reason: "tooLong" } };
      }
      if (prop.enum !== undefined && !prop.enum.includes(raw)) {
        return { ok: false, error: { path: name, reason: "enum" } };
      }
      if (prop.pattern !== undefined && !new RegExp(prop.pattern, "u").test(raw)) {
        return { ok: false, error: { path: name, reason: "pattern" } };
      }
      value[name] = raw;
    } else {
      if (typeof raw !== "boolean") return { ok: false, error: { path: name, reason: "type" } };
      value[name] = raw;
    }
  }
  return { ok: true, value };
}
