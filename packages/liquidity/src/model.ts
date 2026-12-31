export type Network = "mainnet" | "testnet";
export type Venue = "cetus" | "turbos";
export type CreditVenue = "deepbook" | "suilend";
export type Protocol = Venue | CreditVenue | "aftermath";
export const names = { cetus: "Cetus", turbos: "Turbos", deepbook: "DeepBook", suilend: "Suilend", aftermath: "Aftermath" } as const;
export const genesis = {
  mainnet: "4btiuiMPvEENsttpZC7CZ53DruC3MAgfznDbASZ7DR6S",
  testnet: "69WiPg3DAQiwdxfncX6wYQ2siKwAe6L9BZthQea3JNMD",
} as const;
export type Amount = string;
export type Quality = "chain" | "indexed" | "estimated" | "scenario";
export interface Source {
  label: string;
  quality: Quality;
  fetchedAt: number;
  observedAt?: number;
  expiresAt: number;
  checkpoint?: number;
}
export function stale(s: Source, now: number) {
  return !Number.isSafeInteger(s.expiresAt) || now >= s.expiresAt || now + 15_000 < s.fetchedAt ||
    (s.observedAt !== undefined && (s.observedAt > now + 15_000 || s.observedAt <= 0));
}
export function source(label: string, quality: Quality, fetchedAt: number, lifetime: number, observedAt?: number, checkpoint?: number): Source {
  return { label, quality, fetchedAt, observedAt, checkpoint, expiresAt: Math.min(fetchedAt, observedAt ?? fetchedAt) + lifetime };
}

export interface Token {
  type: string;
  symbol: string;
  decimals: number;
  usd?: Amount;
  mark?: Source;
}
export interface Holding {
  token: Token;
  raw: Amount;
  units: Amount;
  usd?: Amount;
}
export interface Reward {
  token: Token;
  rawPerSecondX64: Amount;
  unitsPerSecond: Amount;
  start?: number;
  end?: number;
}
export interface Deployment {
  origin: string;
  published: string;
  expected: string;
  version: number;
  at?: number;
}
export interface Evidence {
  network: Network;
  source: Source;
  warnings: string[];
}
export interface Pool extends Evidence {
  id: string;
  protocol: Venue;
  a: Token;
  b: Token;
  price: Amount; // B per A in human units
  tick: number;
  spacing: number;
  sqrtX64: Amount;
  liquidity: Amount;
  reserveA: Amount;
  reserveB: Amount;
  feePpm: number;
  protocolSharePpm?: number;
  paused: boolean;
  rewards: Reward[];
  market?: Source;
  tvl?: Amount;
  volume24?: Amount;
  grossFees24?: Amount;
  createdAt?: number;
  lastTx?: string;
  lastMutation?: number;
  deployment?: Deployment;
}
export interface Range {
  lower: number;
  upper: number;
  min: Amount;
  max: Amount;
  active: boolean;
  liquidity: Amount;
}
export interface Vault extends Evidence {
  id: string;
  protocol: "cetus";
  pool: Pool;
  share: Token;
  supply: Amount;
  range: Range;
  wrapped: string;
  paused: boolean;
  rebalancing: boolean;
  feeBps: number;
  underlying: Holding[];
  deployment?: Deployment;
}
export interface Position extends Evidence {
  id: string;
  owner: string;
  protocol: Venue;
  kind: "direct" | "vault";
  pool: Pool;
  range: Range;
  holdings: Holding[];
  value?: Amount;
  shares?: Holding;
  vault?: Vault;
  reference?: string;
  fees?: Holding[];
  incentives?: Holding[];
  accrualSource?: Source;
  lastTx?: string;
  lastMutation?: number;
}
export interface Batch<T> {
  items: T[];
  warnings: string[];
  next?: number;
  total?: number;
  partial?: boolean;
  cachedAt?: number;
}
export interface Candle {
  at: number;
  price: Amount;
  volumeUsd?: Amount;
}
export interface Activity {
  digest: string;
  at: number;
  event: string;
  positionId?: string;
  rewardType?: string;
  rewardRaw?: string;
  a?: Amount;
  b?: Amount;
  liquidity?: Amount;
}
export interface DepthBand {
  tick: number;
  price: Amount;
  liquidity: Amount;
}
export interface Details extends Evidence {
  pool: Pool;
  candles: Candle[];
  interval: "hour" | "day";
  candleSource?: Source;
  depth: DepthBand[];
  activity: Activity[];
  volume7d?: Amount;
}
export interface Quote extends Evidence {
  from: Holding;
  to: Holding;
  slippageBps: number;
  floor: Holding;
  paths: { venues: string[]; input: string; output: string }[];
  impactPct?: Amount;
}

export type Operation = "collect-fees" | "supply" | "withdraw" | "borrow" | "repay" | "deposit-vault" | "withdraw-vault" | "add" | "remove" | "collect-rewards";
export interface Capability {
  protocol: Protocol;
  networks: Network[];
  reads: string[];
  operations: Partial<Record<Network, Operation[]>>;
}
export const supported = (c: Capability, network: Network, operation: Operation) =>
  c.networks.includes(network) && !!c.operations[network]?.includes(operation);
