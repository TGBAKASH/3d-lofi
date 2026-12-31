/** Wire-independent, JSON-safe evidence. Amounts and versions are decimal strings.
 * No transaction bytes, wallet signatures, raw Move modules or metadata go here. */
export interface PaymentIntent {
  sender: string;
  recipient: string;
  amount: string; // positive integer MIST
  asset?: string;
  decimals?: number;
  network?: string;
  /** When set, require an Epoch expiration at exactly this trusted epoch. */
  epoch?: string;
}

export interface PtbIssue {
  code: string;
  message: string;
  node?: string;
}

export interface PtbExpiration {
  kind: "None" | "Epoch" | "ValidDuring" | "Validity";
  minEpoch: string | null;
  maxEpoch: string | null;
  minTimestamp: string | null; // whole Unix seconds
  maxTimestamp: string | null;
  chain: string | null;
  nonce: number | null;
  allowedProposers: { epoch: string; proposers: number[] } | null;
}

export interface PtbReference {
  objectId: string;
  version: string;
  digest: string;
}

export interface PtbInput {
  index: number;
  kind: "Pure" | "ImmOrOwnedObject" | "SharedObject" | "Receiving" | "FundsWithdrawal";
  bytes?: number;
  /** Derived only from an explicit SplitCoins or TransferObjects argument. */
  valueType?: "u64" | "address";
  value?: string;
  objectId?: string;
  version?: string;
  digest?: string;
  initialSharedVersion?: string;
  access?: "Mutable" | "Immutable" | "NonExclusiveWrite";
  withdrawal?: {
    source: "Sender" | "Sponsor" | "SenderAllowance" | "FrozenAddress";
    amount: string;
    coinType: string;
    funder?: string;
    allowance?: string;
    seizedFrom?: string;
    seizeAuth?: string;
  };
}

export interface PtbArgument {
  role: string;
  /** Node ID, e.g. gas, input:1 or command:0. */
  source: string;
  /** The subresult of a NestedResult argument. */
  result: number | null;
}

export interface PtbCommand {
  index: number;
  kind: "MoveCall" | "TransferObjects" | "SplitCoins" | "MergeCoins" | "Publish" | "MakeMoveVec" | "Upgrade";
  arguments: PtbArgument[];
  summary: string;
  packages: string[];
  typeArguments: string[];
  moduleCount?: number;
}

export interface PtbMoveCall {
  index: number;
  packageId: string;
  module: string;
  function: string;
  typeArguments: string[];
  target: string;
}

export interface PtbTransfer {
  index: number;
  recipient: string | null;
  objects: PtbArgument[];
  /** Only known when every object is a direct split of the transaction gas coin. */
  amount: string | null;
  asset: "SUI" | null;
}

export interface PtbNode {
  id: string;
  kind: "sender" | "gas" | "input" | "object" | "shared" | "package" | "command" | "recipient" | "effect" | "balance";
  label: string;
  detail: string;
  flagged: boolean;
}

export interface PtbEdge {
  from: string;
  to: string;
  label: string;
}

export interface PtbGraph {
  nodes: PtbNode[];
  edges: PtbEdge[];
}

export interface PtbReport extends PtbGraph {
  /** True only for a supported payment matching an explicitly provided intent.
   * Never constitutes a policy decision, approval or evidence of simulation. */
  ok: boolean;
  decoded: boolean;
  issues: PtbIssue[];
  byteLength: number;
  digest: string | null;
  sender: string | null;
  recipient: string | null;
  amount: string | null;
  asset: "SUI" | null;
  gasOwner: string | null;
  gasPrice: string | null;
  gasBudget: string | null;
  gasPayments: PtbReference[];
  expiration: PtbExpiration | null;
  inputs: PtbInput[];
  commands: PtbCommand[];
  packages: string[];
  moveCalls: PtbMoveCall[];
  transfers: PtbTransfer[];
}

export interface PtbGas {
  computationCost: string;
  storageCost: string;
  storageRebate: string;
  nonRefundableStorageFee: string;
}

export interface PtbBalance {
  address: string;
  coinType: string;
  amount: string;
}

export type PtbOwnerKind = "AddressOwner" | "ObjectOwner" | "Shared" | "Immutable" | "ConsensusAddressOwner" | "Unknown";

export interface PtbObject {
  objectId: string;
  type: string | null;
  role: "gas" | "merged" | "payment" | "unexpected";
  operation: "Created" | "Deleted" | "None" | "Unknown";
  inputOwnerKind: PtbOwnerKind | null;
  outputOwnerKind: PtbOwnerKind | null;
  inputOwner: string | null;
  outputOwner: string | null;
  inputVersion: string | null;
  outputVersion: string | null;
  inputDigest: string | null;
  outputDigest: string | null;
}

export interface PtbEffects {
  phase: "simulation" | "finality";
  /** True only for a fully verified, matching success. */
  ok: boolean;
  /** A verified failed finality result is conclusive for this digest, never successful. */
  verified: boolean;
  status: "success" | "failed" | "unverified";
  issues: PtbIssue[];
  digest: string | null;
  epoch: string | null;
  gas: PtbGas | null;
  fee: string | null;
  balances: PtbBalance[];
  objects: PtbObject[];
  checkpoint: string | null;
  timestampMs: number | null;
  /** Present on journal receipts after a separate raw checkpoint lookup. */
  membership?: {
    checkpointDigest: string; contentsDigest: string; effectsDigest: string;
    position: number; count: number; version: 1 | 2;
  };
  /** Null on simulation or incomplete evidence. False for a conclusive divergence. */
  matchesSimulation: boolean | null;
}
