import { useCitadel } from "../lib/store";
import { PlanWorkspace } from "../TransferLab";

/** The Gate is the starting point for a rehearsal in either view. */
export function GatePanel() {
  const mode = useCitadel(s => s.mode);
  return <PlanWorkspace mode={mode}/>;
}
