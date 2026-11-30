/**
 * CS-33 slice 33-3b - the topology graph: one SVG image, one tab stop, roving
 * focus between nodes (ui-ux.md sections 2/4/6). Every cluster string (kind,
 * name) is rendered as a React text node - never markup. Health is shape +
 * word (never colour alone); colours come from token classes only.
 */
import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactElement } from "react";
import type { TopoKind, TopoNode, Topology } from "../../lib/bindings";
import { describeNode, healthLabel, layoutTopology, neighbor, PAD, type Dir, type PlacedNode } from "../../lib/topology/layout";
import { HealthGlyph } from "./TopologyLegend";

export interface TopologyGraphProps {
  topology: Topology;
  unavailable: TopoKind[];
  /** Enter / double-click on a node. */
  onOpen: (node: TopoNode) => void;
  /** Esc inside the graph (does not bubble). */
  onEscape?: () => void;
}

const ARROWS: Record<string, Dir> = { ArrowLeft: "left", ArrowRight: "right", ArrowUp: "up", ArrowDown: "down" };
const LABEL_MAX = 17;

const EDGE_CLASS: Record<string, string> = {
  routes: "stroke-accent",
  selects: "stroke-info",
  owns: "stroke-muted",
};
/** Distinct dash per kind so edges differ without colour. */
const EDGE_DASH: Record<string, string | undefined> = { routes: undefined, selects: "5 3", owns: "1 3" };

const clip = (s: string): string => (s.length > LABEL_MAX ? `${s.slice(0, LABEL_MAX - 1)}…` : s);

function edgePath(x1: number, y1: number, x2: number, y2: number): string {
  const mid = (x1 + x2) / 2;
  return `M ${x1} ${y1} C ${mid} ${y1}, ${mid} ${y2}, ${x2} ${y2}`;
}

export default function TopologyGraph({ topology, unavailable, onOpen, onEscape }: TopologyGraphProps): ReactElement {
  const layout = useMemo(() => layoutTopology(topology), [topology]);
  const byId = useMemo(() => new Map(layout.nodes.map((n) => [n.id, n])), [layout]);
  // Crop the canvas to the drawn nodes (+ PAD) so a lone root is not a five-layer blank canvas.
  const crop = useMemo(() => {
    if (layout.nodes.length === 0) return { x: 0, width: layout.width };
    const minX = Math.min(...layout.nodes.map((n) => n.x));
    const maxX = Math.max(...layout.nodes.map((n) => n.x + n.w));
    return { x: minX - PAD, width: maxX - minX + PAD * 2 };
  }, [layout]);
  const [active, setActive] = useState<string | null>(null);
  const refs = useRef(new Map<string, SVGGElement>());
  const keyboardMoved = useRef(false);

  const root = byId.get(topology.root);
  const rootText = root ? `${root.kind} ${root.name}` : topology.root;

  // Only move DOM focus after a keyboard move, never on mount or on a data refresh.
  useEffect(() => {
    if (active !== null && keyboardMoved.current) {
      keyboardMoved.current = false;
      refs.current.get(active)?.focus();
    }
  }, [active]);

  // The roving stop falls back to the root (then the first node) until a node is chosen.
  const stop = active !== null && byId.has(active) ? active : (root?.id ?? layout.nodes[0]?.id ?? null);

  const onKeyDown = (e: KeyboardEvent<SVGSVGElement>): void => {
    if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      onEscape?.();
      return;
    }
    const target = (e.target as Element).closest?.("[data-node-id]");
    const fromId = target?.getAttribute("data-node-id") ?? null;
    const dir = ARROWS[e.key];
    if (dir !== undefined) {
      e.preventDefault();
      e.stopPropagation();
      // From the svg itself: enter the graph at the roving stop.
      const next = fromId === null ? stop : neighbor(layout, fromId, dir);
      if (next !== null) {
        keyboardMoved.current = true;
        setActive(next);
        // Same id: the effect would not re-run, so focus now.
        if (next === active) refs.current.get(next)?.focus();
      }
      return;
    }
    if ((e.key === "Enter" || e.key === " ") && fromId !== null) {
      const n = byId.get(fromId);
      if (n) {
        e.preventDefault();
        e.stopPropagation();
        onOpen(n);
      }
    }
  };

  const renderNode = (n: PlacedNode): ReactElement => {
    const label = describeNode(layout, n.id);
    const current = n.id === topology.root;
    return (
      <g
        key={n.id}
        ref={(el) => {
          if (el) refs.current.set(n.id, el);
          else refs.current.delete(n.id);
        }}
        data-testid={`topo-node-${n.id}`}
        data-node-id={n.id}
        data-health={n.health}
        data-current={current ? "true" : "false"}
        role="button"
        tabIndex={n.id === stop ? 0 : -1}
        aria-label={label}
        className="cursor-pointer outline-none [&:focus-visible>rect]:stroke-accent"
        onClick={() => setActive(n.id)}
        onDoubleClick={() => onOpen(n)}
      >
        <title>{label}</title>
        <rect
          x={n.x}
          y={n.y}
          width={n.w}
          height={n.h}
          rx={6}
          className={current ? "fill-panel2 stroke-accent" : "fill-panel stroke-border2"}
          strokeWidth={current ? 2 : 1}
        />
        <HealthGlyph health={n.health} cx={n.x + 14} cy={n.y + n.h / 2} r={5} />
        <text x={n.x + 28} y={n.y + 18} className="fill-muted" fontSize={10}>
          {`${n.kind} · ${healthLabel(n.health)}`}
        </text>
        <text x={n.x + 28} y={n.y + 34} className="fill-fg font-mono" fontSize={12}>
          {clip(n.name)}
        </text>
      </g>
    );
  };

  const empty = layout.nodes.length <= 1 && layout.edges.length === 0;

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      {topology.truncated && (
        <p data-testid="topo-truncated" role="status" className="border-b border-border px-2 py-1 text-xs text-warn">
          {`${topology.omitted} pods hidden — the graph is capped`}
        </p>
      )}
      {layout.droppedNodes > 0 && (
        <p data-testid="topo-clamped" role="status" className="border-b border-border px-2 py-1 text-xs text-warn">
          {`${layout.droppedNodes} more nodes are not drawn`}
        </p>
      )}
      {unavailable.length > 0 && (
        <p data-testid="topo-unavailable-kinds" role="status" className="border-b border-border px-2 py-1 text-xs text-warn">
          {`${unavailable.join(", ")} unavailable — the graph is partial`}
        </p>
      )}
      {empty && (
        <p data-testid="topo-empty" className="border-b border-border px-2 py-1 text-xs text-muted">
          {`Nothing else is connected to ${topology.root} in ${topology.namespace}.`}
        </p>
      )}
      <div className="min-h-0 flex-1 overflow-auto p-2">
        <svg
          data-testid="topology-graph"
          role="img"
          tabIndex={0}
          aria-label={`Topology of ${rootText} in ${topology.namespace}: ${layout.nodes.length} objects, ${layout.edges.length} connections. Arrow keys move between objects, Enter opens one.`}
          width={crop.width}
          height={layout.height}
          viewBox={`${crop.x} 0 ${crop.width} ${layout.height}`}
          className="max-w-none outline-none focus-visible:ring-1 focus-visible:ring-accent"
          onKeyDown={onKeyDown}
        >
          <title>{`Topology of ${rootText} in ${topology.namespace}`}</title>
          {layout.edges.map((e) => (
            <path
              key={`${e.from}->${e.to}:${e.kind}`}
              data-testid={`topo-edge-${e.from}->${e.to}`}
              data-kind={e.kind}
              aria-hidden="true"
              d={edgePath(e.x1, e.y1, e.x2, e.y2)}
              fill="none"
              strokeWidth={1.5}
              strokeDasharray={EDGE_DASH[e.kind]}
              className={EDGE_CLASS[e.kind] ?? "stroke-muted"}
            />
          ))}
          {layout.nodes.map(renderNode)}
        </svg>
      </div>
      {/* Screen-reader alternative: every object and connection as text. */}
      <ul data-testid="topo-sr-list" className="sr-only" aria-label="Objects">
        {layout.nodes.map((n) => (
          <li key={n.id}>{describeNode(layout, n.id)}</li>
        ))}
      </ul>
      <ul data-testid="topo-sr-edges" className="sr-only" aria-label="Connections">
        {layout.edges.map((e) => {
          const a = byId.get(e.from);
          const b = byId.get(e.to);
          return (
            <li key={`${e.from}->${e.to}:${e.kind}`}>
              {`${a?.kind ?? ""} ${a?.name ?? e.from} ${e.kind} ${b?.kind ?? ""} ${b?.name ?? e.to}`}
            </li>
          );
        })}
      </ul>
    </div>
  );
}
