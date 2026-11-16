/**
 * CS-21-0 web-demo fixtures — minimal deterministic YAML renderer for the
 * demo manifests (design.md section 21-0). The UI has no YAML parser and no
 * dependency may be added; the demo only needs to EMIT the fixed fixture
 * documents, so this is a small block-style writer (2-space indent, plain
 * scalars unless quoting is required, `JSON.stringify` for quoted strings).
 * Not a general-purpose serializer — inputs are the controlled fixture docs.
 */

/** Exactly the backend's Secret mask (`normalize_for_display`). */
export const SECRET_MASK = "<masked>";

/** YAML indicator characters that force quoting when leading a scalar. */
const LEADING_INDICATOR = /^[-?:,[\]{}#&*!|>'"%@`]/;
const BOOL_NULL = /^(true|false|null|yes|no|on|off|~)$/i;
const NUMBER = /^[+-]?(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?$/;

function needsQuote(s: string): boolean {
  if (s === "") return true;
  if (/^\s|\s$/.test(s)) return true;
  if (LEADING_INDICATOR.test(s)) return true;
  if (s.includes(": ") || s.includes(" #") || s.endsWith(":")) return true;
  if (BOOL_NULL.test(s) || NUMBER.test(s)) return true;
  // Control characters (the fixtures never contain them; fail safe anyway).
  for (let i = 0; i < s.length; i += 1) {
    const c = s.charCodeAt(i);
    if (c < 0x20 || c === 0x7f) return true;
  }
  return false;
}

function scalar(value: unknown): string {
  if (value === null || value === undefined) return "null";
  if (typeof value === "string") return needsQuote(value) ? JSON.stringify(value) : value;
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  return JSON.stringify(value);
}

function isObject(value: unknown): value is Record<string, unknown> | unknown[] {
  return value !== null && typeof value === "object";
}

/** Block-style lines for `value` at `indent` spaces (no trailing newline). */
function emit(value: unknown, indent: number): string[] {
  const pad = " ".repeat(indent);
  if (!isObject(value)) return [pad + scalar(value)];
  if (Array.isArray(value)) {
    if (value.length === 0) return [pad + "[]"];
    const lines: string[] = [];
    for (const item of value) {
      if (isObject(item)) {
        const sub = emit(item, indent + 2);
        lines.push(pad + "- " + sub[0].slice(indent + 2), ...sub.slice(1));
      } else {
        lines.push(pad + "- " + scalar(item));
      }
    }
    return lines;
  }
  const entries = Object.entries(value);
  if (entries.length === 0) return [pad + "{}"];
  const lines: string[] = [];
  for (const [key, v] of entries) {
    const k = needsQuote(key) ? JSON.stringify(key) : key;
    if (isObject(v)) {
      const sub = emit(v, indent + 2);
      if (sub.length === 1 && (sub[0].endsWith("{}") || sub[0].endsWith("[]"))) {
        lines.push(`${pad}${k}: ${sub[0].trim()}`);
      } else {
        lines.push(`${pad}${k}:`, ...sub);
      }
    } else {
      lines.push(`${pad}${k}: ${scalar(v)}`);
    }
  }
  return lines;
}

/** Render a fixture document as YAML text (one trailing newline). */
export function renderYaml(doc: Record<string, unknown>): string {
  return emit(doc, 0).join("\n") + "\n";
}
