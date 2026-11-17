/**
 * CS-23-4 acceptance (planner-owned, READ-ONLY for implementers) - the frozen
 * decision function of design.md 23-4 and feature.md B1-B5, plus the source
 * guards of review-23-0 req 6 / review-23-3 INFO-4 (only global
 * `events.<x>.listen`; no window-control API in the webview).
 */
import { describe, expect, it } from "vitest";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { decideClusterSwitch } from "./clusterSwitch";

describe("decideClusterSwitch (design.md 23-4, feature B1-B5)", () => {
  it("B1/OQ-6: an unbound window connects in place under BOTH policies", () => {
    expect(decideClusterSwitch("newWindow", null, "prod")).toEqual({ kind: "connectInPlace" });
    expect(decideClusterSwitch("keepTabs", null, "prod")).toEqual({ kind: "connectInPlace" });
  });

  it("B2: target == bound cluster is a noop under both policies", () => {
    expect(decideClusterSwitch("newWindow", "prod", "prod")).toEqual({ kind: "noop" });
    expect(decideClusterSwitch("keepTabs", "prod", "prod")).toEqual({ kind: "noop" });
  });

  it("B3: newWindow + a different target opens-or-focuses a window for the target", () => {
    expect(decideClusterSwitch("newWindow", "prod", "stage")).toEqual({ kind: "openOrFocusWindow", cluster: "stage" });
  });

  it("B4: keepTabs + a different target rebinds in place, old tabs stale from the old cluster", () => {
    expect(decideClusterSwitch("keepTabs", "prod", "stage")).toEqual({ kind: "rebindInPlace", staleFrom: "prod" });
  });

  it("is pure and compares names exactly (case-sensitive, no trimming)", () => {
    expect(decideClusterSwitch("newWindow", "Prod", "prod")).toEqual({ kind: "openOrFocusWindow", cluster: "prod" });
    expect(decideClusterSwitch("newWindow", "prod", "prod ")).toEqual({ kind: "openOrFocusWindow", cluster: "prod " });
    const a = decideClusterSwitch("keepTabs", "a", "b");
    const b = decideClusterSwitch("keepTabs", "a", "b");
    expect(a).toEqual(b);
    expect(a).not.toBe(b);
  });
});

/** Non-test source files under ui/src (bindings.ts included: generated, must stay clean). */
function sources(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) sources(p, out);
    else if (/\.(ts|tsx)$/.test(name) && !/\.test\.(ts|tsx)$/.test(name)) out.push(p);
  }
  return out;
}
const SRC = join(__dirname, "..", "..");

describe("req 6 source guard (capability = event listen/unlisten only; review-23-3 INFO-4)", () => {
  const files = sources(SRC);
  // Comments stripped: generated/hand docs may mention these names (e.g. bindings.ts doc comments).
  const read = (p: string) =>
    readFileSync(p, "utf8")
      .replace(/\/\*[\s\S]*?\*\//g, "")
      .replace(/^\s*\/\/.*$/gm, "");
  const notBindings = (p: string) => !p.endsWith("bindings.ts");

  it("scans a non-trivial source set", () => {
    expect(files.length).toBeGreaterThan(50);
  });

  it("no window-control API anywhere in ui/src (getCurrentWindow, getCurrentWebviewWindow, setTitle, getVersion)", () => {
    const banned = /\b(getCurrentWindow|getCurrentWebviewWindow|getCurrent|setTitle|getVersion|getAllWindows|WebviewWindow)\b/;
    expect(files.filter((p) => banned.test(read(p)))).toEqual([]);
  });

  it("no value import of @tauri-apps/api/{window,webview,webviewWindow,app} (bindings.ts has only generated type-only import())", () => {
    const banned = /\bfrom\s+["']@tauri-apps\/api\/(window|webview|webviewWindow|app)["']/;
    expect(files.filter((p) => banned.test(read(p)))).toEqual([]);
  });

  it("listeners use the global generated `events.<x>.listen(handler)`, never a window/webview target", () => {
    const re = /\.listen\(\s*[A-Za-z_.]*(window|webview)/i;
    expect(files.filter(notBindings).filter((p) => re.test(read(p)))).toEqual([]);
  });

  it("the UI never emits events (capability has no allow-emit)", () => {
    const re = /\.(emit|emitTo)\(/;
    expect(files.filter(notBindings).filter((p) => re.test(read(p)))).toEqual([]);
  });

  it("window_open / window_take_intent are reached only through lib/window/windowIpc.ts (+ generated bindings)", () => {
    const re = /windowOpen|windowTakeIntent|window_open|window_take_intent/;
    const hits = files.filter(notBindings).filter((p) => !p.endsWith("windowIpc.ts")).filter((p) => re.test(read(p)));
    expect(hits).toEqual([]);
  });

  it("the UI never reads or sends a window label", () => {
    const re = /\bwindowLabel\b|\bwindow_label\b|\bgetCurrentLabel\b/;
    expect(files.filter(notBindings).filter((p) => re.test(read(p)))).toEqual([]);
  });
});
