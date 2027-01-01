/** Wire contract for the isolated treasury review service. All amounts are
 * integer MIST strings, including in the audit record. Dates are UTC ms. */
export type Role = "maker" | "risk" | "treasury" | "auditor";
export type Actor = { id: string; name: string; role: Role };
export type Mandate = {
  version: string; limit: string; perRequest: string; dualAt: string; ttlMs: number;
  recipients: { name: string; address: string }[];
};
export type Action = "approve" | "reject" | "withdraw";
export type ControlCommand = { key: string; policy: string } & (
  | { action: "submit"; reference: string; purpose: string; recipient: string; amount: string }
  | { action: Action; id: string; version: number; note: string }
);
export type ControlEvent = {
  seq: number; at: number; actor: Actor; action: Action | "submit" | "expire" | "invalidate";
  note: string; id: string; version: number; heldAfter: string;
  /** Digest over the approved payment, mandate, event and stored retry receipt. */
  proof?: string;
};
export type Payment = {
  id: string; reference: string; purpose: string; recipient: string; amount: string;
  maker: Actor; createdAt: number; expiresAt: number; policy: string; version: number;
  // Server-observed inputs at submission. Older records can lack this field.
  reviewBasis?: { recipientHeldBefore: string; dualAt: string };
  status: "pending" | "approved" | "rejected" | "withdrawn" | "expired" | "invalidated";
  required: Role[]; approvals: Actor[];
};
export type ControlSnapshot = {
  mode: "team"; actor: Actor; mandate: Mandate;
  now: number; held: string; payments: Payment[]; events: ControlEvent[];
  authorizesExecution: false;
};
export type ControlUnconfigured = {
  mode: "unconfigured"; configured: false; authorizesExecution: false;
};
