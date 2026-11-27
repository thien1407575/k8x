/**
 * cs-38 [red] acceptance — IconButton contract (DECISIONS #57; design.md
 * section 3; specs/icon-actions/spec.md). Planner-owned — READ-ONLY for
 * implementers. jsdom cannot measure pixels, so the 24 px target and the focus
 * ring are pinned as class tokens.
 */
import { createRef } from "react";
import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import IconButton, {
  ICON_BUTTON_BASE,
  ICON_BUTTON_ICON_ONLY,
  ICON_BUTTON_SAFE,
  ICON_BUTTON_WITH_TEXT,
} from "./IconButton";
import { SAFE_DISABLED_CLASS } from "../mutation/ResourceActions";
import source from "./IconButton.tsx?raw";

const split = (s: string) => s.split(/\s+/).filter(Boolean);
const tokens = (el: Element) => split(el.getAttribute("class") ?? "");

describe("IconButton — icon-only", () => {
  it("is a real button with aria-label, title, one decorative icon and no text", () => {
    render(<IconButton icon="copy" label="Copy name" data-testid="b" />);
    const btn = screen.getByRole("button", { name: "Copy name" });
    expect(btn.tagName).toBe("BUTTON");
    expect(btn.getAttribute("type")).toBe("button");
    expect(btn.getAttribute("aria-label")).toBe("Copy name");
    expect(btn.getAttribute("title")).toBe("Copy name");
    expect(btn.getAttribute("data-testid")).toBe("b");
    expect(btn.textContent).toBe("");
    const svgs = btn.querySelectorAll("svg");
    expect(svgs).toHaveLength(1);
    expect(svgs[0].getAttribute("data-icon")).toBe("copy");
    expect(svgs[0].getAttribute("aria-hidden")).toBe("true");
  });

  it("puts the shortcut in the tooltip only, never in the accessible name", () => {
    render(<IconButton icon="new-window" label="New window" shortcut="Ctrl+Shift+N" />);
    const btn = screen.getByRole("button", { name: "New window" });
    expect(btn.getAttribute("title")).toBe("New window (Ctrl+Shift+N)");
    expect(btn.getAttribute("aria-label")).toBe("New window");
  });

  it("an explicit title overrides the computed tooltip (name unchanged)", () => {
    render(<IconButton icon="terminal" label="New terminal" title="Safe cluster: read-only." />);
    const btn = screen.getByRole("button", { name: "New terminal" });
    expect(btn.getAttribute("title")).toBe("Safe cluster: read-only.");
  });

  it("carries the 24 px hit-target and focus-visible ring class tokens", () => {
    render(<IconButton icon="refresh" label="Refresh" />);
    const t = tokens(screen.getByRole("button", { name: "Refresh" }));
    for (const token of [...split(ICON_BUTTON_BASE), ...split(ICON_BUTTON_ICON_ONLY)]) expect(t).toContain(token);
    expect(t).toEqual(expect.arrayContaining(["h-6", "w-6", "focus-visible:ring-2", "focus-visible:ring-accent"]));
  });

  it("appends layout-only caller classes after the frozen tokens", () => {
    render(<IconButton icon="refresh" label="Refresh" className="ml-auto" />);
    const t = tokens(screen.getByRole("button", { name: "Refresh" }));
    expect(t).toContain("ml-auto");
    expect(t).toContain("h-6");
  });
});

describe("IconButton — icon + text", () => {
  it("shows the text next to the icon; name stays the label; no fixed square width", () => {
    render(<IconButton icon="delete" label="Delete…" text="Delete…" />);
    const btn = screen.getByRole("button", { name: "Delete…" });
    expect(btn.textContent).toBe("Delete…");
    expect(btn.querySelector('svg[data-icon="delete"][aria-hidden="true"]')).not.toBeNull();
    const t = tokens(btn);
    for (const token of split(ICON_BUTTON_WITH_TEXT)) expect(t).toContain(token);
    expect(t).toContain("h-6");
    expect(t).toContain("px-2");
    expect(t).not.toContain("w-6");
  });
});

describe("IconButton — behaviour", () => {
  it("click calls onClick once", () => {
    const onClick = vi.fn();
    render(<IconButton icon="copy" label="Copy" onClick={onClick} />);
    fireEvent.click(screen.getByRole("button", { name: "Copy" }));
    expect(onClick).toHaveBeenCalledTimes(1);
  });

  it("native disabled blocks the click and stays natively disabled", () => {
    const onClick = vi.fn();
    render(<IconButton icon="refresh" label="Refresh" disabled onClick={onClick} />);
    const btn = screen.getByRole("button", { name: "Refresh" }) as HTMLButtonElement;
    expect(btn.disabled).toBe(true);
    fireEvent.click(btn);
    expect(onClick).not.toHaveBeenCalled();
  });

  it("passes aria-pressed, aria-expanded, aria-haspopup, aria-busy, aria-keyshortcuts and ref through", () => {
    const ref = createRef<HTMLButtonElement>();
    render(
      <IconButton
        ref={ref}
        icon="wrap"
        label="Wrap lines"
        aria-pressed={true}
        aria-expanded={false}
        aria-haspopup="menu"
        aria-busy={true}
        aria-keyshortcuts="Alt+W"
      />,
    );
    const btn = screen.getByRole("button", { name: "Wrap lines" });
    expect(ref.current).toBe(btn);
    expect(btn.getAttribute("aria-pressed")).toBe("true");
    expect(btn.getAttribute("aria-expanded")).toBe("false");
    expect(btn.getAttribute("aria-haspopup")).toBe("menu");
    expect(btn.getAttribute("aria-busy")).toBe("true");
    expect(btn.getAttribute("aria-keyshortcuts")).toBe("Alt+W");
  });

  it("a caller cannot override type, aria-label or the safe aria-disabled", () => {
    const hostile = { type: "submit", "aria-label": "Hijack", "aria-disabled": false };
    render(<IconButton icon="copy" label="Copy" safe={{ reasonId: "why", nudge: () => undefined }} {...(hostile as object)} />);
    const btn = screen.getByRole("button", { name: "Copy" });
    expect(btn.getAttribute("type")).toBe("button");
    expect(btn.getAttribute("aria-disabled")).toBe("true");
  });
});

describe("IconButton — safe gate (DECISIONS #55)", () => {
  it("aria-disabled + described by the reason, focusable, click nudges instead of acting; name unchanged", () => {
    const onClick = vi.fn();
    const nudge = vi.fn();
    render(
      <>
        <IconButton icon="scale" label="Scale…" text="Scale…" onClick={onClick} safe={{ reasonId: "why", nudge }} />
        <span id="why">Safe cluster: read-only. Turn off in Settings › Clusters</span>
      </>,
    );
    const btn = screen.getByRole("button", { name: "Scale…" }) as HTMLButtonElement;
    expect(btn.getAttribute("aria-disabled")).toBe("true");
    expect(btn.getAttribute("aria-describedby")).toBe("why");
    expect(btn.disabled).toBe(false);
    expect(btn.getAttribute("aria-label")).toBe("Scale…");
    fireEvent.click(btn);
    expect(nudge).toHaveBeenCalledTimes(1);
    expect(onClick).not.toHaveBeenCalled();
    const t = tokens(btn);
    for (const token of split(SAFE_DISABLED_CLASS)) expect(t).toContain(token);
  });

  it("native disabled wins over the safe gate: neither handler runs", () => {
    const onClick = vi.fn();
    const nudge = vi.fn();
    render(<IconButton icon="scale" label="Scale…" disabled onClick={onClick} safe={{ reasonId: "why", nudge }} />);
    const btn = screen.getByRole("button", { name: "Scale…" }) as HTMLButtonElement;
    expect(btn.disabled).toBe(true);
    fireEvent.click(btn);
    expect(onClick).not.toHaveBeenCalled();
    expect(nudge).not.toHaveBeenCalled();
  });

  it("without `safe` there is no aria-disabled and no dashed styling", () => {
    render(<IconButton icon="copy" label="Copy" />);
    const btn = screen.getByRole("button", { name: "Copy" });
    expect(btn.hasAttribute("aria-disabled")).toBe(false);
    expect(tokens(btn)).not.toContain("border-dashed");
  });

  it("ICON_BUTTON_SAFE equals SAFE_DISABLED_CLASS (no drift)", () => {
    expect(ICON_BUTTON_SAFE).toBe(SAFE_DISABLED_CLASS);
  });
});

describe("IconButton — source contract", () => {
  it("has no raw HTML injection, remote reference or third-party import", () => {
    const code = source.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:])\/\/.*$/gm, "$1");
    for (const banned of [/dangerouslySetInnerHTML/, /innerHTML/, /https?:/, /from\s+["'](?!react["']|\.\/|\.\.\/)/]) {
      expect(code, String(banned)).not.toMatch(banned);
    }
  });
});
