import type { SuiGrpcClient } from "@mysten/sui/grpc";

type Integer = string | number | bigint;
export function fixtureCheckpointBytes(txDigest:string,effects:Uint8Array,epoch:bigint,height:bigint,
  time:{seconds:bigint;nanos:number},fault?:string):unknown;
export type FixtureMode = "success" | "failure" | "feeChange" | "credit" | "objectChange" | "owner" |
  "unexpected" | "epoch" | "noEffectsBcs" | "badEffectsBcs" | "missingObjects" | "missingType" |
  "substitute" | "missingGas" | "wrongEffects" | "event" | "asset" | "mismatch" | "wrongDigest" |
  "wrongSender" | "missingBytes" | "missingBalances";

export interface PtbFixtureOptions {
  sender?: string;
  epoch?: Integer;
  chainIdentifier?: string;
  balance?: Integer;
  coinBalances?: Integer[];
  checkpoint?: Integer;
  now?: () => number;
}

export function createPtbFixture(options?: PtbFixtureOptions): {
  sender: string;
  client: SuiGrpcClient;
  calls: string[];
  state: {
    epoch: bigint;
    chain: string;
    chainIdentifier: string;
    checkpoint: bigint;
    gasPrice: bigint;
    gasBudget: bigint;
    version: bigint;
    simulation: FixtureMode;
    receipt: FixtureMode | "missing";
    membership: "valid" | "legacy" | "missing" | "effects" | "absent" | "duplicate" | "trailing" | "header" |
      "raw" | "summary" | "sequence" | "epoch" | "time" | "binding" | "version";
    offline: boolean;
    balance: bigint;
    timestampMs: number | null;
  };
  request(path: string, body: Uint8Array): Buffer;
  seedReceipt(bytes?: Uint8Array, options?: {
    mode?: FixtureMode; timestampMs?: number; checkpoint?: Integer;
  }): string;
};
