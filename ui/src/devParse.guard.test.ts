/**
 * CS-42 guard: `vite dev` compiles .tsx through Babel (@vitejs/plugin-react),
 * `vite build` through esbuild. Babel rejects some TS syntax esbuild accepts
 * (e.g. an annotated async arrow inside `?:`), so CI (build) missed a dev-only
 * breakage. This test parses every .tsx under ui/src with Babel's parser, using
 * the same plugins plugin-react enables (jsx + typescript).
 *
 * @babel/parser is only a transitive dependency (pnpm does not expose it to
 * ui/), so it is resolved through @vitejs/plugin-react -> @babel/core ->
 * @babel/parser. No new dependency.
 */
import { createRequire } from "node:module";
import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";

const hereRequire = createRequire(import.meta.url);
const pluginReactRequire = createRequire(hereRequire.resolve("@vitejs/plugin-react"));
const coreRequire = createRequire(pluginReactRequire.resolve("@babel/core"));
const { parse } = coreRequire("@babel/parser") as {
  parse: (code: string, opts: Record<string, unknown>) => unknown;
};

const OPTS = { sourceType: "module", plugins: ["jsx", "typescript"] };
const SRC = join(process.cwd(), "src");

function tsxFiles(dir: string): string[] {
  const out: string[] = [];
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isDirectory()) out.push(...tsxFiles(p));
    else if (e.name.endsWith(".tsx")) out.push(p);
  }
  return out;
}

describe("Babel (vite dev) can parse every .tsx", () => {
  it("parser rejects the known-bad pattern (guard is live)", () => {
    const bad = "const f = c ? async (a: string): Promise<void> => { await a; } : undefined;";
    expect(() => parse(bad, OPTS)).toThrow();
  });

  const files = tsxFiles(SRC);
  it("finds tsx files", () => expect(files.length).toBeGreaterThan(0));

  it.each(files.map((f) => [relative(SRC, f), f] as const))("%s", (_name, file) => {
    expect(() => parse(readFileSync(file, "utf8"), OPTS)).not.toThrow();
  });
});
