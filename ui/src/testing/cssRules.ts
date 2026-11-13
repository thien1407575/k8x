/**
 * Test-only CSS reader (cs-ui-q1). jsdom applies no stylesheet, so the
 * acceptance tests check `ui/src/index.css` structurally: every block with its
 * prelude, its direct declarations and the preludes of its ancestors.
 *
 * Deliberately tiny: comments stripped, braces matched, no string/escape
 * handling (index.css has no `{`/`}`/`;` inside values). Not imported by
 * production code. Planner-owned — READ-ONLY for implementers.
 */

export interface CssDecl {
  /** Lower-case property name (custom properties keep their case). */
  prop: string;
  /** Value without `!important`, whitespace collapsed. */
  value: string;
  important: boolean;
}

export interface CssBlock {
  /** Normalised prelude: whitespace collapsed, `'` → `"`. `@theme`, `@layer base`, `body`, … */
  prelude: string;
  /** Declarations written directly in this block (not in nested blocks). */
  decls: CssDecl[];
  /** Preludes of the enclosing blocks, outermost first. */
  parents: string[];
}

function normalise(text: string): string {
  return text.replace(/\s+/g, " ").replace(/'/g, '"').trim();
}

function parseDecls(direct: string): CssDecl[] {
  const out: CssDecl[] = [];
  for (const raw of direct.split(";")) {
    const idx = raw.indexOf(":");
    if (idx <= 0) continue;
    const prop = raw.slice(0, idx).trim();
    if (prop === "" || prop.startsWith("@")) continue;
    let value = normalise(raw.slice(idx + 1));
    const important = /!important$/i.test(value);
    if (important) value = value.replace(/\s*!important$/i, "");
    out.push({ prop: prop.startsWith("--") ? prop : prop.toLowerCase(), value, important });
  }
  return out;
}

/** Every block of `text`, in source order of their closing brace. */
export function parseCss(text: string): CssBlock[] {
  const src = text.replace(/\/\*[\s\S]*?\*\//g, "");
  const blocks: CssBlock[] = [];
  const stack: { prelude: string; direct: string }[] = [];
  let pending = "";
  for (const ch of src) {
    if (ch === "{") {
      // The prelude is the text since the last `;`, `{` or `}` at this level.
      const cut = Math.max(pending.lastIndexOf(";"), -1);
      const prelude = normalise(pending.slice(cut + 1));
      if (stack.length > 0) stack[stack.length - 1].direct += pending.slice(0, cut + 1);
      stack.push({ prelude, direct: "" });
      pending = "";
    } else if (ch === "}") {
      const top = stack.pop();
      if (top === undefined) {
        pending = "";
        continue;
      }
      top.direct += pending;
      pending = "";
      blocks.push({
        prelude: top.prelude,
        decls: parseDecls(top.direct),
        parents: stack.map((s) => s.prelude),
      });
    } else {
      pending += ch;
    }
  }
  return blocks;
}

/** Split a selector list at top-level commas (commas inside `(...)` kept). */
export function selectorsOf(prelude: string): string[] {
  const out: string[] = [];
  let depth = 0;
  let cur = "";
  for (const ch of prelude) {
    if (ch === "(") depth += 1;
    if (ch === ")") depth -= 1;
    if (ch === "," && depth === 0) {
      out.push(normalise(cur));
      cur = "";
    } else {
      cur += ch;
    }
  }
  if (cur.trim() !== "") out.push(normalise(cur));
  return out;
}

/** Last declaration of `prop` in `block` (cascade order inside one block). */
export function declOf(block: CssBlock, prop: string): CssDecl | undefined {
  const all = block.decls.filter((d) => d.prop === prop);
  return all[all.length - 1];
}

/** `--color-*` custom properties declared directly in `block` (name → value). */
export function colorTokensOf(block: CssBlock): Map<string, string> {
  const out = new Map<string, string>();
  for (const d of block.decls) if (d.prop.startsWith("--color-")) out.set(d.prop, d.value);
  return out;
}

/** Names of the `var(--color-*)` references in a value, in order. */
export function tokenRefs(value: string): string[] {
  return Array.from(value.matchAll(/var\(\s*(--color-[a-z0-9-]+)\s*\)/g), (m) => m[1]);
}
