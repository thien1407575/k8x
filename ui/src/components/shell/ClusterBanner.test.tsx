/**
 * CS-27 acceptance (R-27-b) — the cluster banner is the titlebar's only
 * cluster element and is itself editable (UXR-27): a native button while a
 * cluster is bound, plain text for "No cluster".
 */
import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import ClusterBanner from "./ClusterBanner";

const EVIL = '<img src=x onerror="alert(1)">';

describe("ClusterBanner (CS-27)", () => {
  it("bound + onChange: a native button labelled 'Change cluster: <name>' that calls onChange", () => {
    const onChange = vi.fn();
    render(<ClusterBanner cluster="prod-eu-west" onChange={onChange} />);
    const btn = screen.getByRole("button", { name: "Change cluster: prod-eu-west" });
    expect(btn.tagName).toBe("BUTTON");
    expect(btn.getAttribute("type")).toBe("button");
    expect(btn.getAttribute("data-testid")).toBe("cluster-banner");
    expect(btn.textContent).toBe("prod-eu-west");
    fireEvent.click(btn);
    expect(onChange).toHaveBeenCalledTimes(1);
  });

  it("keeps the accent class on the bound button", () => {
    render(<ClusterBanner cluster="prod-eu-west" accentClass="text-prod" onChange={vi.fn()} />);
    expect(screen.getByTestId("cluster-banner").className).toContain("text-prod");
  });

  it("renders nothing when unbound (CS-52: 'No cluster' lives in the titlebar pill)", () => {
    const { container } = render(<ClusterBanner cluster={null} onChange={vi.fn()} />);
    expect(container.firstChild).toBeNull();
    expect(screen.queryByTestId("cluster-banner")).toBeNull();
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("without onChange it is plain text", () => {
    render(<ClusterBanner cluster="prod-eu-west" />);
    expect(screen.queryByRole("button")).toBeNull();
    expect(screen.getByTestId("cluster-banner").textContent).toBe("prod-eu-west");
  });

  it("hostile names render as text only", () => {
    render(<ClusterBanner cluster={EVIL} onChange={vi.fn()} />);
    const el = screen.getByTestId("cluster-banner");
    expect(el.textContent).toBe(EVIL);
    expect(el.querySelector("img")).toBeNull();
  });
});
