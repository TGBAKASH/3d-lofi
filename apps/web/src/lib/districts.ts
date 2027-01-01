import { BookOpen, Castle, FlaskConical, Landmark, ScanLine, Send } from "lucide-react";
import type { District } from "./store";

export const navigation = [
  { id: "gate", label: "Transfer lab", map: "The Gate", icon: FlaskConical, mapIcon: Castle, sub: "Plan the next 24 hours" },
  { id: "tribunal", label: "Tribunal", map: "Tribunal", icon: ScanLine, sub: "Check a request" },
  { id: "execution", label: "Execution", map: "Execution", icon: Send, sub: "Simulate and review" },
  { id: "treasury", label: "Treasury", map: "Treasury", icon: Landmark, sub: "Limits and vault" },
  { id: "archive", label: "Archive", map: "Archive", icon: BookOpen, sub: "Revisit decisions" },
] as const satisfies readonly { id: District; label: string; map: string; icon: typeof Send; mapIcon?: typeof Send; sub: string }[];

export const currentDistrict = (id: District) => navigation.find(n => n.id === id)!;
