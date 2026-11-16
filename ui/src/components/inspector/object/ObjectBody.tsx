/**
 * CS-21-2c body of the generic object panel: Overview + JSON + Events. STUB —
 * DOM contract in `ObjectBody.test.tsx` / tasks.md "21-2c kickoff".
 */
import type { ObjectView } from "../../../lib/api";
import type { ResourceRef } from "../../../lib/bindings";
import type { LoadObjectEvents } from "./ObjectEvents";

export type LoadObjectView = (clusterId: string, target: ResourceRef) => Promise<ObjectView>;

export type ObjectBodyProps = {
  clusterId: string;
  target: ResourceRef;
  loadView: LoadObjectView;
  loadEvents: LoadObjectEvents;
};

export default function ObjectBody(props: ObjectBodyProps) {
  void props;
  return null;
}
