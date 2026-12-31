// A separate Node process owns its own SQLite connection and offline SDK.
// The parent releases both checks together after the two connections open.
import { createNetwork } from "../src/testnet.ts";
import { openVerification, localOperator } from "../src/verification.ts";
import { createPtbFixture } from "../../../tools/ptb-fixture.mjs";
import { TESTNET_GENESIS } from "../../../packages/policy/src/rulebook.ts";

const [path,id,v,at]=process.argv.slice(2);
if(!path || !id || !v || !at || !process.send)throw Error("Verification test arguments missing");
const clock=()=>Number(at);
const f=createPtbFixture({now:clock,chainIdentifier:TESTNET_GENESIS,coinBalances:[2_000_000_000n,2_000_000_000n]});
const service=openVerification({path,clock,network:createNetwork(f.client,clock)});
process.once("message",async()=>{
  try{
    const result=await service.handle(localOperator,{action:"check",id,version:Number(v)});
    process.send?.({phase:result.selected?.phase,failed:result.selected?.ruling?.failed,reason:result.selected?.reason});
  }finally{service.close();process.disconnect?.();}
});
process.send("ready");
