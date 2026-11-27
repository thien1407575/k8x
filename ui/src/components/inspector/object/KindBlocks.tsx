/**
 * CS-48 renderer for the pure `KindBlock[]` model (lib/inspect/kindBlocks.ts, design §2/§7).
 * Every string arrives sanitized and capped from the model and renders as a React text node.
 * Links are buttons: the host decides navigation (`onShowResource`), as for the CS-46 owner links.
 * Testids: `kind-block-<id>` per block, `kind-link` per link button, `kind-chip` per chip.
 */
import type { ReactElement } from "react";
import type { BlockCell, BlockChip, BlockTone, KindBlock, ResourceLink } from "../../../lib/inspect/kindBlocks";

export type KindBlocksProps = {
  blocks: readonly KindBlock[];
  /** `ResourceLink.namespace: null` (cluster-scoped) maps to `""`, as `onShowResource` takes a string. */
  onShowResource?: (args: { gvr: string; namespace: string; select: string }) => void;
};

const CHIP_CLASS = "mono max-w-full truncate rounded border border-border bg-panel px-1.5 py-0.5 text-xs text-fg";
const CHIP_WRITE_CLASS = "mono max-w-full truncate rounded border border-warn/40 bg-warn/10 px-1.5 py-0.5 text-xs text-warn";
const LINK_CLASS =
  "mono min-h-6 min-w-0 text-left [overflow-wrap:anywhere] text-accent hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent";

const TONE_TEXT: Readonly<Record<BlockTone, string>> = {
  ok: "text-ok",
  warn: "text-warn",
  err: "text-err",
  info: "text-accent",
  muted: "text-muted",
};
const TONE_BAR: Readonly<Record<BlockTone, string>> = {
  ok: "bg-ok",
  warn: "bg-warn",
  err: "bg-err",
  info: "bg-accent",
  muted: "bg-muted",
};
/** Tone words next to colour (never colour alone). */
const TONE_WORD: Readonly<Record<BlockTone, string>> = { ok: "OK", warn: "Warning", err: "Error", info: "Info", muted: "" };

function Chip({ chip }: { chip: BlockChip }): ReactElement {
  const cls = chip.write === true ? CHIP_WRITE_CLASS : chip.tone !== undefined ? `${CHIP_CLASS} ${TONE_TEXT[chip.tone]}` : CHIP_CLASS;
  return (
    <span data-testid="kind-chip" className={cls}>
      {chip.text}
    </span>
  );
}

function LinkButton({
  link,
  text,
  onShowResource,
}: {
  link: ResourceLink;
  text: string;
  onShowResource: KindBlocksProps["onShowResource"];
}): ReactElement {
  if (onShowResource === undefined) {
    return (
      <span data-testid="kind-text" className="mono min-w-0 [overflow-wrap:anywhere] text-fg">
        {text}
      </span>
    );
  }
  return (
    <button
      type="button"
      data-testid="kind-link"
      className={LINK_CLASS}
      onClick={() => onShowResource({ gvr: link.gvr, namespace: link.namespace ?? "", select: link.name })}
    >
      {text}
    </button>
  );
}

function Cell({ cell, onShowResource }: { cell: BlockCell; onShowResource: KindBlocksProps["onShowResource"] }): ReactElement {
  const text = cell.text ?? "";
  return (
    <span className="flex min-w-0 flex-wrap items-center gap-1">
      {cell.link !== undefined ? (
        <LinkButton link={cell.link} text={text} onShowResource={onShowResource} />
      ) : (
        text !== "" && (
          <span
            data-testid="kind-text"
            className={`min-w-0 [overflow-wrap:anywhere] ${cell.mono === true ? "mono" : ""} ${cell.tone !== undefined ? TONE_TEXT[cell.tone] : "text-fg"}`}
          >
            {text}
            {cell.tone !== undefined && TONE_WORD[cell.tone] !== "" && <span className="sr-only"> ({TONE_WORD[cell.tone]})</span>}
          </span>
        )
      )}
      {cell.chips?.map((c, i) => <Chip key={`${c.text}-${i}`} chip={c} />)}
    </span>
  );
}

function Block({ block, onShowResource }: { block: KindBlock; onShowResource: KindBlocksProps["onShowResource"] }): ReactElement {
  const headingId = `kind-block-${block.id}-h`;
  return (
    <section data-testid={`kind-block-${block.id}`} aria-labelledby={headingId} className="border-b border-border px-3 py-2 text-xs">
      <h3 id={headingId} className="flex items-baseline gap-2 pb-1 text-xs font-medium uppercase tracking-wide text-faint">
        {block.title}
        {block.hint !== undefined && <span className="font-normal normal-case tracking-normal text-muted">{block.hint}</span>}
      </h3>
      {block.banner !== undefined && (
        <div
          role={block.banner.tone === "err" ? "alert" : "status"}
          data-testid="kind-banner"
          className={`mb-2 rounded border px-2 py-1.5 ${block.banner.tone === "err" ? "border-err/40 bg-err/10" : "border-warn/40 bg-warn/10"}`}
        >
          <p className={`font-medium [overflow-wrap:anywhere] ${block.banner.tone === "err" ? "text-err" : "text-warn"}`}>{block.banner.title}</p>
          {block.banner.text !== "" && <p className="mt-0.5 text-muted [overflow-wrap:anywhere]">{block.banner.text}</p>}
        </div>
      )}
      {block.progress !== undefined && (
        <div
          role="progressbar"
          aria-label={`${block.title} elapsed`}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={Math.round(block.progress.percent)}
          data-testid="kind-progress"
          className="mb-2 h-1.5 w-full overflow-hidden rounded bg-panel2"
        >
          <div className={`h-full ${TONE_BAR[block.progress.tone]}`} style={{ width: `${block.progress.percent}%` }} />
        </div>
      )}
      {block.kv?.map((r, i) => (
        <div key={`${r.label}-${i}`} className="flex gap-2 py-0.5">
          <span className="w-28 shrink-0 text-muted">{r.label}</span>
          <Cell cell={r.cell} onShowResource={onShowResource} />
        </div>
      ))}
      {block.table !== undefined &&
        (block.table.rows.length === 0 ? (
          <p data-testid="kind-empty" className="text-muted">
            {block.table.empty ?? "None."}
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-left">
              <thead>
                <tr>
                  {block.table.columns.map((c) => (
                    <th key={c} scope="col" className="border-b border-border px-1 py-1 font-medium text-muted">
                      {c}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {block.table.rows.map((row, ri) => (
                  <tr key={ri} data-testid="kind-row" className="min-h-6 border-b border-border align-top last:border-b-0">
                    {row.map((cell, ci) => (
                      <td key={ci} className="px-1 py-1">
                        <Cell cell={cell} onShowResource={onShowResource} />
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ))}
    </section>
  );
}

export default function KindBlocks({ blocks, onShowResource }: KindBlocksProps): ReactElement | null {
  if (blocks.length === 0) return null;
  return (
    <div data-testid="kind-blocks">
      {blocks.map((b) => (
        <Block key={b.id} block={b} onShowResource={onShowResource} />
      ))}
    </div>
  );
}
