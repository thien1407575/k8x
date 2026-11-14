/**
 * CS-10a acceptance — pin banner + "About terminal pinning" copy
 * (design.md §4 banner table; MUST 7/8/10). Planner-owned — READ-ONLY.
 */
import { describe, expect, it } from "vitest";
import { PIN_BEST_EFFORT_NOTE, PIN_TOOLS_NOTE, PIN_USER_FILE_COMMANDS, pinBanner } from "./pin";

describe("pinBanner", () => {
  it("no banner while the pin is applied or unknown", () => {
    expect(pinBanner(null)).toBeNull();
    expect(pinBanner({ state: "applied" })).toBeNull();
  });

  it("lost / not-applied rows (frozen copy)", () => {
    expect(pinBanner({ state: "lost", reason: { kind: "overlayRemoved" } })).toEqual({
      tone: "warning",
      title: "Pin lost",
      detail: "The pinned kubeconfig overlay was removed — kubectl now uses your default context.",
    });
    expect(pinBanner({ state: "lost", reason: { kind: "overlayUnreadable" } })).toEqual({
      tone: "warning",
      title: "Pin lost",
      detail: "The pinned kubeconfig overlay was changed and can no longer be read.",
    });
    expect(pinBanner({ state: "lost", reason: { kind: "currentContextEmpty" } })).toEqual({
      tone: "warning",
      title: "Pin lost",
      detail: "current-context was unset in this terminal — kubectl falls back to your kubeconfig.",
    });
    expect(pinBanner({ state: "notApplied", reason: { kind: "wslShell" } })).toEqual({
      tone: "warning",
      title: "Pin not applied",
      detail: "WSL shells do not inherit KUBECONFIG — this terminal uses WSL's own kubeconfig.",
    });
  });

  it("switched: info banner names the new context and says the window context is unchanged", () => {
    expect(
      pinBanner({ state: "lost", reason: { kind: "switched", context: "prod-eu", namespace: "payments" } }),
    ).toEqual({
      tone: "info",
      title: "Context changed in terminal",
      detail: "This terminal now uses prod-eu (namespace payments). The window context is unchanged.",
    });
    expect(pinBanner({ state: "lost", reason: { kind: "switched", context: "dev", namespace: null } })?.detail).toBe(
      "This terminal now uses dev (namespace from your kubeconfig). The window context is unchanged.",
    );
  });

  it("context names stay plain text (rendered by React, never HTML)", () => {
    const evil = "<img src=x onerror=alert(1)>";
    expect(
      pinBanner({ state: "lost", reason: { kind: "switched", context: evil, namespace: null } })?.detail,
    ).toContain(evil);
  });
});

describe("About terminal pinning copy (MUST 10)", () => {
  const all = [PIN_BEST_EFFORT_NOTE, PIN_TOOLS_NOTE, ...PIN_USER_FILE_COMMANDS].join("\n");

  it("says best-effort and never claims isolation", () => {
    expect(PIN_BEST_EFFORT_NOTE).toMatch(/best-effort/);
    expect(all.toLowerCase()).not.toMatch(/isolat|sandbox/);
  });

  it("lists the kubectl config commands that still edit the user's kubeconfig", () => {
    for (const cmd of ["set-context", "set-credentials", "rename-context", "unset current-context"]) {
      expect(
        PIN_USER_FILE_COMMANDS.some((c) => c.startsWith("kubectl config ") && c.includes(cmd)),
        cmd,
      ).toBe(true);
    }
  });

  it("tools note: kubectl verified, helm/k9s expected, others untested, kubectx fails closed, backups", () => {
    for (const word of [/kubectl/, /helm/, /k9s/, /untested/, /kubectx/, /backup/]) {
      expect(PIN_TOOLS_NOTE, String(word)).toMatch(word);
    }
  });
});
