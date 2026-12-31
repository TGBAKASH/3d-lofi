import { readFileSync } from "node:fs";
import type { Details, Pool, Token, Vault, Venue } from "@citadel/liquidity/model";
import { Chain, type MoveObject } from "../src/liquidity/chain.ts";
import { Transport } from "../src/liquidity/transport.ts";
import { decodeShape, makePool, PoolReader } from "../src/liquidity/pools.ts";
import { directPosition } from "../src/liquidity/positions.ts";

type Section=Venue|"test";
interface Read {pool:MoveObject;nft:MoveObject;child?:Record<string,unknown>;tokens:Token[];events?:{eventType:string;bcs:string}[]}
export const captured=JSON.parse(readFileSync(new URL("./fixtures/glacier.json",import.meta.url),"utf8")) as
  {raw:Record<Section,Read>;vault:Vault;detail:Details;turbos:Pool;other:Pool};
export function samplePosition(section:Section) {
  const {nft,pool:obj,child,tokens}=captured.raw[section];
  const venue=section==="test"?"cetus":section;
  const chain=new Chain(section==="test"?"testnet":"mainnet",new Transport({env:{},fetcher:async()=>{throw Error("offline");}}));
  const reader=new PoolReader(chain,venue);
  const shape=decodeShape(obj,venue,reader.origin);
  const pool=makePool(shape,venue,chain,new Map(tokens.map(t=>[t.type,t])),undefined,undefined,200000);
  return directPosition(nft.owner!,nft,pool,child);
}
