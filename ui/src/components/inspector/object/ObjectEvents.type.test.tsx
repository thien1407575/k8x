/** CS-21-2d acceptance - review-21-2c NIT: `e.type` is cluster text, so it goes through `displayText`. */
import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import ObjectEvents from "./ObjectEvents";
import type { ResourceEvents_Serialize, ResourceRef } from "../../../lib/bindings";

const target: ResourceRef = { group: "apps", version: "v1", resource: "deployments", namespace: "checkout", name: "web" };

describe("ObjectEvents event type", () => {
  it("strips bidi/control characters from the type in the meta line", async () => {
    const r: ResourceEvents_Serialize = {
      events: [
        {
          type: "Nor‮mal\u001b[31m" as unknown as ResourceEvents_Serialize["events"][number]["type"],
          reason: "Scheduled",
          message: "assigned",
          count: 1,
          source: null,
          fieldPath: null,
          firstSeen: null,
          lastSeen: null,
          ageSecs: 30,
          firstAgeSecs: 30,
        },
      ],
      truncated: false,
    };
    render(<ObjectEvents clusterId="prod" target={target} loadEvents={async () => r} />);
    const el = await screen.findByTestId("object-event-0");
    expect(el.textContent).not.toContain("‮");
    expect(el.textContent).not.toContain("\u001b");
    expect(el.textContent).toContain("Normal");
  });
});
