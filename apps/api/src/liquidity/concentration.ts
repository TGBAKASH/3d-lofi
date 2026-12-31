import { scanBatch, scanLimit, verifiedConcentration, type SupplierSnapshot } from "@citadel/liquidity/concentration";
import { stale, type Batch } from "@citadel/liquidity/model";
import type { MarginPool } from "@citadel/liquidity/margin";
import { address, integer } from "@citadel/liquidity/money";
import type { Chain } from "./chain.ts";
import { margin, supplierRow } from "./margin.ts";
import { flag, list, record, unavailable } from "./shared.ts";

const bad=()=>unavailable("Could not reconcile supplier shares at this checkpoint. Retry the scan.");
const expired=()=>unavailable("The supplier snapshot expired. Start a fresh scan.");
const fields="nodes{name{json type{repr}} value{...on MoveValue{json type{repr}}}} pageInfo{startCursor endCursor hasNextPage hasPreviousPage}";
const declaration="($id:SuiAddress!,$at:UInt53!,$after:String";
const maxRounds=scanBatch/100;

interface Scan {
  snapshot:SupplierSnapshot;
  table:string;
  ids:Set<string>;
  cursors:Set<string>;
  after?:string;
  before?:string;
  boundary?:string;
}

function advance(scan:Scan,page:unknown,count:number,reverse:boolean) {
  const result=record(page),info=record(result.pageInfo),rows=list(result.nodes,50);
  const s=scan.snapshot;
  const continues=flag(reverse?info.hasPreviousPage:info.hasNextPage);
  if(rows.length!==count || continues!==(s.entries>count))throw bad();
  const cursor=reverse?info.startCursor:info.endCursor;
  if(typeof cursor!=="string" || !cursor || cursor.length>2048 || scan.cursors.has(cursor))throw bad();
  scan.cursors.add(cursor);
  if(reverse)scan.before=cursor;
  else scan.after=cursor;
  let observed=BigInt(s.observed);
  const leaders=s.largest.map(BigInt);
  for(const [i,row] of rows.entries()) {
    const {cap,shares}=supplierRow(row);
    if(scan.ids.has(cap))throw bad();
    if(reverse&&i===0)scan.boundary=cap;
    scan.ids.add(cap);
    s.scanned++;
    if(shares==="0")continue;
    s.active++;
    const amount=BigInt(shares);
    observed+=amount;
    leaders.push(amount);
  }
  if(observed>BigInt(s.total))throw bad();
  s.observed=String(observed);
  s.largest=leaders.sort((a,b)=>a>b?-1:a===b?0:1).slice(0,5).map(String);
}

// Address.dynamicFields permits at most 50 rows per page. Walk both ends of
// the same checkpoint in one query. The table size fixes each last slice.
async function step(chain:Chain,scan:Scan) {
  const s=scan.snapshot;
  for(let n=0;n<maxRounds && s.scanned<Math.min(scanLimit,s.entries);n++){
    if(stale(s.source,chain.http.now()))throw expired();
    const count=Math.min(s.entries,scanLimit)-s.scanned;
    const front=Math.min(count,50),back=Math.min(count-front,50);
    const query="address(address:$id,atCheckpoint:$at){address front:dynamicFields(first:"+front+",after:$after){"+fields+"}"+
      (back?" back:dynamicFields(last:"+back+",before:$before){"+fields+"}":"")+"}";
    const {data,source}=await chain.read(query,{id:scan.table,at:s.source.checkpoint,after:scan.after??null,
      ...back?{before:scan.before??null}:{}},declaration+(back?",$before:String":"")+")");
    const root=record(data.address);
    if(address(root.address)!==scan.table || !source.checkpoint || source.checkpoint<s.source.checkpoint!)throw bad();
    advance(scan,root.front,front,false);
    if(back)advance(scan,root.back,back,true);
  }
  // Confirm adjacency of the two halves. A faulty size or a dropped row
  // must not produce a complete result, even when that row had zero shares.
  if(s.scanned===s.entries && scan.boundary) {
    const {data,source}=await chain.read("address(address:$id,atCheckpoint:$at){address dynamicFields(first:1,after:$after){"+fields+"}}",
      {id:scan.table,at:s.source.checkpoint,after:scan.after},declaration+")");
    const root=record(data.address),nodes=list(record(root.dynamicFields).nodes,1);
    if(address(root.address)!==scan.table || !source.checkpoint || source.checkpoint<s.source.checkpoint! ||
      nodes.length!==1 || supplierRow(nodes[0]).cap!==scan.boundary)throw bad();
  }
}

// Selection is restricted to registered pools. A request advances at most
// 400 positions. Only this short-lived server state holds deduplication IDs.
export class SupplierReader {
  private scans=new Map<string,{scan:Scan;timer:ReturnType<typeof setTimeout>}>();
  private chain:Chain;
  private pools:()=>Promise<Batch<MarginPool>>;
  constructor(chain:Chain,pools:()=>Promise<Batch<MarginPool>>) {this.chain=chain;this.pools=pools;}

  private remove(id:string) {
    const old=this.scans.get(id);
    if(old)clearTimeout(old.timer);
    this.scans.delete(id);
  }
  close(){for(const id of this.scans.keys())this.remove(id);}

  async read(id:string,checkpoint?:number):Promise<SupplierSnapshot> {
    if(this.chain.net!=="mainnet" || !margin.pools.some(([pool])=>pool===id))throw bad();
    const {http}=this.chain;
    // Reject stale continuation requests before they can throttle a fresh scan.
    const existing=this.scans.get(id)?.scan.snapshot;
    if(checkpoint!==undefined&&(!existing || existing.source.checkpoint!==checkpoint || stale(existing.source,http.now())))
      throw expired();
    const result=await http.cache.read("mainnet:concentration:"+id,0,async()=>{
      let scan=this.scans.get(id)?.scan;
      if(scan&&stale(scan.snapshot.source,http.now())){this.remove(id);scan=undefined;}
      if(checkpoint!==undefined&&scan?.snapshot.source.checkpoint!==checkpoint)throw expired();
      if(!scan) {
        const pool=(await this.pools()).items.find(p=>p.id===id);
        if(!pool || pool.network!=="mainnet" || !pool.source.checkpoint || stale(pool.source,http.now()))throw bad();
        scan={ids:new Set(),cursors:new Set(),table:address(pool.table),snapshot:{
          network:"mainnet",protocol:"deepbook",pool:id,asset:pool.asset.type,source:pool.source,
          entries:integer(pool.entries,0,Number.MAX_SAFE_INTEGER),total:pool.supplyShares,
          active:0,scanned:0,observed:"0",largest:[]
        }};
      }
      // Work on a copy. If a page fails we retain the last verified prefix.
      const next:Scan={...scan,ids:new Set(scan.ids),cursors:new Set(scan.cursors),snapshot:{...scan.snapshot}};
      const s=next.snapshot;
      if(s.scanned&&s.scanned===Math.min(s.entries,scanLimit))return s;
      await step(this.chain,next);
      if(stale(s.source,http.now()))throw expired();
      const {more}=verifiedConcentration(s,id,http.now());
      if(!more){next.ids.clear();next.cursors.clear();delete next.boundary;delete next.after;delete next.before;}
      this.remove(id);
      const timer=setTimeout(()=>this.remove(id),Math.max(1,s.source.expiresAt-http.now()));
      timer.unref();
      this.scans.set(id,{scan:next,timer});
      return s;
    });
    if(checkpoint!==undefined&&result.source.checkpoint!==checkpoint)throw expired();
    return result;
  }
}
