// Offline audit only. Accept explicit local filenames. Never send private JSON
// to a service or print its instructions, addresses, references or commands.
import { readFileSync, statSync } from "node:fs";
import { parseArgs } from "node:util";
import { checkReviewText, reviewFingerprint, MAX_REVIEW_FILE } from "../packages/policy/src/reviewFile.ts";
import { replayReview } from "../apps/api/src/replayReview.ts";

const usage="npm run review:check -- <private-review.json> [--sha256 <saved fingerprint>] [--journal <trusted local SQLite file>]";
const local=path=>typeof path==="string"&&path.length>0&&!/^(?:[\\/]{2}|[a-z]+:\/\/)/i.test(path);
let problem=usage;
try{
  const {positionals,values}=parseArgs({allowPositionals:true,options:{
    sha256:{type:"string"},journal:{type:"string"},help:{type:"boolean"},
  }});
  if(values.help){console.log(usage);}
  else{
    const [file]=positionals;
    if(positionals.length!==1||!local(file)||(values.journal!==undefined&&!local(values.journal)))throw Error();
    problem="Choose a readable local review JSON file up to 2 MiB.";
    const info=statSync(file);
    if(!info.isFile()||!info.size||info.size>MAX_REVIEW_FILE)throw Error();
    const text=new TextDecoder("utf-8",{fatal:true,ignoreBOM:true}).decode(readFileSync(file));
    const sha256=await reviewFingerprint(text);
    problem="The file differs from the supplied SHA-256 fingerprint.";
    if(values.sha256!==undefined&&sha256!==values.sha256.toLowerCase())throw Error();
    problem="The review file failed its format, transaction or evidence checks.";
    const check=checkReviewText(text);
    problem="Journal replay failed. Check the original database, software version and stored event history.";
    const replay=values.journal?replayReview(text,values.journal):undefined;
    console.log(JSON.stringify({
      sha256,fingerprint:values.sha256?"matched":"not supplied",phase:check.phase,revision:check.version,policy:check.policyVersion,
      transaction:check.report?.digest??"no supported payment recorded",simulation:check.simulation,finality:check.finality,
      journal:replay??"not supplied",authorizesExecution:false,
      limits:"Local consistency only. No provider contact, wallet verification or independent proof of finality.",
    },null,2));
  }
}catch{
  console.error(problem);process.exitCode=1;
}
