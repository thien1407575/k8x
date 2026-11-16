/**
 * CS-21-2c Events section of the generic object panel. STUB — DOM contract in
 * `ObjectEvents.test.tsx` / tasks.md "21-2c kickoff".
 */
import type { ResourceEvents } from "../../../lib/api";
import type { ResourceRef } from "../../../lib/bindings";

export type LoadObjectEvents = (clusterId: string, target: ResourceRef) => Promise<ResourceEvents>;

export type ObjectEventsProps = {
  clusterId: string;
  target: ResourceRef;
  loadEvents: LoadObjectEvents;
};

export default function ObjectEvents(props: ObjectEventsProps) {
  void props;
  return null;
}
