/**
 * ContextPicker — STUB (red commit, CS-05).
 *
 * Real titlebar context select (current context marked, connect on pick)
 * lands in the green commit.
 */

type ContextPickerProps = {
  contexts?: Record<string, unknown>[];
};

export default function ContextPicker(props: ContextPickerProps) {
  return (
    <select>
      <option>stub — {props.contexts?.length ?? 0} contexts</option>
    </select>
  );
}
