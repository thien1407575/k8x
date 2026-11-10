/**
 * PodsTable — STUB (red commit, CS-05).
 *
 * Real static pods table (kubectl-style columns, status chip = color+icon+text,
 * error rows flagged) lands in the green commit.
 */

type PodsTableProps = {
  pods?: Record<string, unknown>[];
};

export default function PodsTable(props: PodsTableProps) {
  return (
    <table>
      <tbody>
        <tr>
          <td>stub — {props.pods?.length ?? 0} rows</td>
        </tr>
      </tbody>
    </table>
  );
}
