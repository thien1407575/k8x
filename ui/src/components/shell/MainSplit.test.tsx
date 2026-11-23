/**
 * CS-31 (31-3 component pass) acceptance — MainSplit (ui-ux.md §3 table, §4
 * states, §5 interaction, §6 accessibility; feature.md B13). Planner-owned —
 * READ-ONLY for implementers (escalate after 2 CI failures).
 *
 * Contract pinned here (tasks.md OQ-21..OQ-23): MainSplit is layout only — it
 * renders what `renderGroup(0|1)` returns and owns the divider. Split
 * orientation names the arrangement: "horizontal" = side by side (separator
 * `aria-orientation="vertical"`, Left/Right arrows), "vertical" = stacked
 * (separator `aria-orientation="horizontal"`, Up/Down arrows). Ratio is permille
 * 200..800; the separator exposes percent (`aria-valuenow` 20..80); arrows move
 * 5 % (50 permille), Home/End jump to 20 / 80 %. Pointer drag is geometry and is
 * covered by the deferred GUI evidence (DECISIONS #32), not here.
 */
import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, within } from "@testing-library/react";
import MainSplit, { type MainSplitProps } from "./MainSplit";

function setup(over: Partial<MainSplitProps> = {}) {
  const renderGroup = vi.fn((group: 0 | 1) => <div data-testid={`content-${group}`}>content {group}</div>);
  const props: MainSplitProps = {
    split: { orientation: "horizontal", ratio: 500 },
    renderGroup,
    secondaryEmpty: false,
    onRatioChange: vi.fn(),
    onUnsplit: vi.fn(),
    ...over,
  };
  const view = render(<MainSplit {...props} />);
  return { props, renderGroup, rerender: (next: Partial<MainSplitProps>) => view.rerender(<MainSplit {...props} {...next} />) };
}

const separator = () => screen.getByRole("separator", { name: "Resize main groups" });

describe("MainSplit - not split", () => {
  it("renders only group 0: no divider, no second group, renderGroup(1) never called", () => {
    const { renderGroup } = setup({ split: null });
    expect(screen.getByTestId("content-0")).toBeTruthy();
    expect(screen.queryByTestId("content-1")).toBeNull();
    expect(screen.queryByRole("separator")).toBeNull();
    expect(screen.queryByRole("region", { name: "Main group 2" })).toBeNull();
    expect(renderGroup).not.toHaveBeenCalledWith(1);
  });
});

describe("MainSplit - split", () => {
  it("renders two labelled regions, each with its own group content, and one divider between them", () => {
    setup();
    const one = screen.getByRole("region", { name: "Main group 1" });
    const two = screen.getByRole("region", { name: "Main group 2" });
    expect(within(one).getByTestId("content-0")).toBeTruthy();
    expect(within(two).getByTestId("content-1")).toBeTruthy();
    expect(screen.getAllByRole("separator")).toHaveLength(1);
    expect(one.compareDocumentPosition(separator()) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(separator().compareDocumentPosition(two) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("the divider is a focusable separator exposing orientation and the ratio in percent", () => {
    setup({ split: { orientation: "horizontal", ratio: 500 } });
    const sep = separator();
    expect(sep.tabIndex).toBe(0);
    expect(sep.getAttribute("aria-orientation")).toBe("vertical"); // side by side: the divider line is vertical
    expect(sep.getAttribute("aria-valuemin")).toBe("20");
    expect(sep.getAttribute("aria-valuemax")).toBe("80");
    expect(sep.getAttribute("aria-valuenow")).toBe("50");
  });

  it("a stacked split has a horizontal divider; aria-valuenow follows the ratio", () => {
    const { rerender } = setup({ split: { orientation: "vertical", ratio: 250 } });
    expect(separator().getAttribute("aria-orientation")).toBe("horizontal");
    expect(separator().getAttribute("aria-valuenow")).toBe("25");
    rerender({ split: { orientation: "vertical", ratio: 725 } });
    expect(separator().getAttribute("aria-valuenow")).toBe("72.5");
  });

  it("sizes the groups by the ratio (flex-basis in percent)", () => {
    setup({ split: { orientation: "horizontal", ratio: 250 } });
    expect((screen.getByRole("region", { name: "Main group 1" }) as HTMLElement).style.flexBasis).toBe("25%");
    expect((screen.getByRole("region", { name: "Main group 2" }) as HTMLElement).style.flexBasis).toBe("75%");
  });
});

describe("MainSplit - keyboard resize (ui-ux §5)", () => {
  it("side by side: Right/Left move the divider 5 % and the key is consumed", () => {
    const { props } = setup({ split: { orientation: "horizontal", ratio: 500 } });
    expect(fireEvent.keyDown(separator(), { key: "ArrowRight" })).toBe(false);
    expect(props.onRatioChange).toHaveBeenLastCalledWith(550);
    expect(fireEvent.keyDown(separator(), { key: "ArrowLeft" })).toBe(false);
    expect(props.onRatioChange).toHaveBeenLastCalledWith(450);
  });

  it("side by side: Up/Down do nothing", () => {
    const { props } = setup({ split: { orientation: "horizontal", ratio: 500 } });
    fireEvent.keyDown(separator(), { key: "ArrowUp" });
    fireEvent.keyDown(separator(), { key: "ArrowDown" });
    expect(props.onRatioChange).not.toHaveBeenCalled();
  });

  it("stacked: Down/Up move the divider 5 %, Left/Right do nothing", () => {
    const { props } = setup({ split: { orientation: "vertical", ratio: 500 } });
    fireEvent.keyDown(separator(), { key: "ArrowDown" });
    expect(props.onRatioChange).toHaveBeenLastCalledWith(550);
    fireEvent.keyDown(separator(), { key: "ArrowUp" });
    expect(props.onRatioChange).toHaveBeenLastCalledWith(450);
    vi.mocked(props.onRatioChange).mockClear();
    fireEvent.keyDown(separator(), { key: "ArrowLeft" });
    fireEvent.keyDown(separator(), { key: "ArrowRight" });
    expect(props.onRatioChange).not.toHaveBeenCalled();
  });

  it("Home / End jump to 20 % / 80 %; a step past the limit clamps to 800", () => {
    const { props } = setup({ split: { orientation: "horizontal", ratio: 500 } });
    fireEvent.keyDown(separator(), { key: "Home" });
    expect(props.onRatioChange).toHaveBeenLastCalledWith(200);
    fireEvent.keyDown(separator(), { key: "End" });
    expect(props.onRatioChange).toHaveBeenLastCalledWith(800);
    const near = setup({ split: { orientation: "horizontal", ratio: 790 } });
    fireEvent.keyDown(screen.getAllByRole("separator").at(-1) as HTMLElement, { key: "ArrowRight" });
    expect(near.props.onRatioChange).toHaveBeenLastCalledWith(800);
  });

  it("other keys are ignored and not consumed", () => {
    const { props } = setup();
    expect(fireEvent.keyDown(separator(), { key: "a" })).toBe(true);
    expect(fireEvent.keyDown(separator(), { key: "Enter" })).toBe(true);
    expect(props.onRatioChange).not.toHaveBeenCalled();
  });
});

describe("MainSplit - empty secondary group (ui-ux §4)", () => {
  const TEXT = "Nothing here. Move a tab to this group or open a resource.";

  it("shows the empty text and an Unsplit button inside group 2; the button calls onUnsplit", () => {
    const { props } = setup({ secondaryEmpty: true });
    const two = screen.getByRole("region", { name: "Main group 2" });
    expect(within(two).getByText(TEXT)).toBeTruthy();
    fireEvent.click(within(two).getByRole("button", { name: "Unsplit" }));
    expect(props.onUnsplit).toHaveBeenCalledTimes(1);
  });

  it("shows neither while group 2 holds tabs", () => {
    setup({ secondaryEmpty: false });
    expect(screen.queryByText(TEXT)).toBeNull();
    expect(screen.queryByRole("button", { name: "Unsplit" })).toBeNull();
  });
});
