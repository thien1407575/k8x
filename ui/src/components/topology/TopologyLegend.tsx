/**
 * CS-33 slice 33-3b - topology legend. Health is shape + word, never colour
 * alone (ui-ux.md section 6); edge kinds are listed as text. Tokens only.
 */
import type { ReactElement } from "react";
import type { TopoHealth } from "../../lib/bindings";
import { healthLabel, healthShape } from "../../lib/topology/layout";

const HEALTHS: readonly TopoHealth[] = ["ok", "warn", "bad", "unknown"];

const FILL: Record<TopoHealth, string> = {
  ok: "fill-ok",
  warn: "fill-warn",
  bad: "fill-err",
  unknown: "fill-muted",
};

/** One health glyph centred on (cx, cy) with half-size r. SVG children only. */
export function HealthGlyph({ health, cx, cy, r }: { health: TopoHealth; cx: number; cy: number; r: number }): ReactElement {
  const shape = healthShape(health);
  const cls = FILL[health];
  switch (shape) {
    case "circle":
      return <circle data-shape={shape} className={cls} cx={cx} cy={cy} r={r} />;
    case "triangle":
      return <polygon data-shape={shape} className={cls} points={`${cx},${cy - r} ${cx + r},${cy + r} ${cx - r},${cy + r}`} />;
    case "square":
      return <rect data-shape={shape} className={cls} x={cx - r} y={cy - r} width={r * 2} height={r * 2} />;
    default:
      return <polygon data-shape={shape} className={cls} points={`${cx},${cy - r} ${cx + r},${cy} ${cx},${cy + r} ${cx - r},${cy}`} />;
  }
}

const EDGES: readonly { kind: string; text: string }[] = [
  { kind: "routes", text: "routes: Ingress to Service" },
  { kind: "selects", text: "selects: Service to Pod (label selector)" },
  { kind: "owns", text: "owns: owner to owned object" },
];

export default function TopologyLegend(): ReactElement {
  return (
    <div data-testid="topology-legend" className="flex flex-wrap items-center gap-x-4 gap-y-1 border-t border-border px-2 py-1 text-xs text-muted">
      <ul className="flex items-center gap-3" aria-label="Health legend">
        {HEALTHS.map((h) => (
          <li key={h} data-testid={`topo-legend-${h}`} className="inline-flex items-center gap-1">
            <svg width={14} height={14} viewBox="0 0 14 14" aria-hidden="true">
              <HealthGlyph health={h} cx={7} cy={7} r={5} />
            </svg>
            <span>{healthLabel(h)}</span>
          </li>
        ))}
      </ul>
      <ul data-testid="topo-legend-edges" className="flex flex-wrap items-center gap-x-3" aria-label="Edge legend">
        {EDGES.map((e) => (
          <li key={e.kind}>{e.text}</li>
        ))}
      </ul>
    </div>
  );
}
