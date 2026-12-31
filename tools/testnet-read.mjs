// Explicit public Testnet read and non-executing dry run. No signing, submission or wallet.
// The sample input comes from a public checkpoint. Never store or print the participants.
import { randomUUID } from "node:crypto";
import { testnetClient,createNetwork } from "../apps/api/src/testnet.ts";
import { checkpointMember } from "../apps/api/src/checkpoint.ts";
import { localOperator,openVerification } from "../apps/api/src/verification.ts";
import { TESTNET_GENESIS } from "../packages/policy/src/rulebook.ts";

const signal=AbortSignal.timeout(30_000);
let reads=0;
const client=testnetClient((input,options)=>{
  const url=new URL(input);
  if(url.origin!=="https://fullnode.testnet.sui.io" ||
      !/^\/sui\.rpc\.v2\.(LedgerService|StateService|TransactionExecutionService)\/(GetCheckpoint|GetTransaction|GetServiceInfo|GetEpoch|GetBalance|ListOwnedObjects|BatchGetObjects|SimulateTransaction)$/.test(url.pathname) ||
      ++reads>28)throw new Error("Read guard");
  return fetch(input,{...options,signal:AbortSignal.any([signal,...(options?.signal?[options.signal]:[])])});
});
const network=createNetwork(client);
const forbidden=async()=>{throw new Error("Read only");};
let repeated=false,byteCount=0;
const service=openVerification({path:":memory:",network:{...network,signature:forbidden,deliver:forbidden,
  async simulate(intent,tx,stop){
    const initial=await network.simulate(intent,tx,stop);
    if(!initial.ok)return initial;
    byteCount=tx.bytes.length;
    const fresh=await network.recheck(intent,tx.bytes,stop);
    const second=await network.simulate(intent,fresh,stop);
    repeated=JSON.stringify(initial)===JSON.stringify(second);
    if(!repeated)throw new Error("Unstable dry run");
    return second;
  },
}});
const run=cmd=>service.handle(localOperator,cmd);
try {
  const {response:info}=await client.ledgerService.getServiceInfo({},{abort:signal});
  if(info.chainId!==TESTNET_GENESIS || info.chain!=="testnet")throw new Error("Unexpected chain");
  const {response:{checkpoint:c}}=await client.ledgerService.getCheckpoint({
    checkpointId:{oneofKind:"sequenceNumber",sequenceNumber:info.checkpointHeight},
    readMask:{paths:["sequence_number","transactions.transaction.sender","transactions.digest","summary.timestamp","summary.epoch"]},
  },{abort:signal});
  console.log("Public Testnet read",new Date().toISOString(),"epoch",String(c.summary.epoch),"checkpoint",String(c.sequenceNumber));
  const transaction=c.transactions[0]?.digest;
  if(!transaction)throw new Error("No public checkpoint sample");
  const {response:{transaction:t}}=await client.ledgerService.getTransaction({digest:transaction,readMask:{paths:["digest","effects.bcs","timestamp","checkpoint"]}},{abort:signal});
  if(t.digest!==transaction||t.checkpoint!==c.sequenceNumber)throw new Error("Reference mismatch");
  const membership=await checkpointMember(client,{transaction,effects:t.effects.bcs.value,sequence:t.checkpoint,epoch:c.summary.epoch,
    timestampMs:Number(t.timestamp.seconds)*1000+t.timestamp.nanos/1e6},signal);
  if(!membership)throw new Error("Checkpoint mismatch");
  console.log("Verified one historical transaction and effects in checkpoint v"+membership.version,"of",membership.count);
  let complete=false;
  const senders=[...new Set(c.transactions.map(t=>t.transaction?.sender).filter(s=>s&&!/^0x0+$/.test(s)))].slice(0,3);
  for(const sender of senders){
    if(signal.aborted)break;
    const {selected:d}=await run({action:"create",key:randomUUID(),policy:1,instruction:"Send 0.000000001 SUI to Bob on Testnet",sender,reference:"READ-ONLY"});
    const {selected:r,budget}=await run({action:"check",id:d.id,version:d.version});
    console.log("1 MIST",r.phase,r.ruling?.decision,"reviewers",r.council?.findings.length,
      "checked bytes",byteCount,"unchanged on repeat",repeated,"net fee in MIST",r.simulation?.fee??"unknown");
    if(r.phase==="AWAITING_APPROVAL"){
      const end=await run({action:"cancel",id:r.id,version:r.version});
      if(!repeated||budget.reserved!=="1"||!r.council?.complete||!r.simulation?.ok||r.approval||
          end.selected.phase!=="CANCELLED"||end.budget.reserved!=="0"||end.budget.pending!=="0")throw new Error("Review invariant");
      console.log("Cancelled before approval. Hold released. Public read requests",reads);
      complete=true;break;
    }
    if(!r.simulation && !r.inspection)console.log("Preflight",r.reason);
    if(r.simulation || r.inspection){
      console.log("Check stopped",r.simulation?.issues.map(i=>i.code),r.ruling?.failed);
      process.exitCode=1;break;
    }
  }
  if(!complete&&!process.exitCode){
    console.log("No stable object-backed public sample at this checkpoint. No execution attempted.");process.exitCode=2;
  }
}catch(e){console.log("Read unavailable",e.name,e.code??e.status??"unavailable");process.exitCode=1;}
finally{service.close();}
