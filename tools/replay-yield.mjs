import assert from "node:assert/strict";
import { readFileSync, statSync } from "node:fs";
import { breakdown, feeWindow, netProjection, yieldVersion } from "@citadel/liquidity/yield";

const file=process.argv[2];
if(!file||!statSync(file).isFile()||statSync(file).size>32_000_000)throw Error("Choose one exported yield or fee JSON file up to 32 MB.");
const data=JSON.parse(readFileSync(file,"utf8"));
const clean=value=>JSON.parse(JSON.stringify(value));
if(data.version===yieldVersion) {
  const current=breakdown(data.input);
  assert.deepEqual(clean(current),data.output);
  const {capital,costs,frequency,result}=data.scenario;
  assert.deepEqual(clean(netProjection(capital,current.total,costs,Number(frequency))),result);
  console.log("Pool APR and cost projection reproduced.");
} else if(data.version==="glacier.fees.1") {
  const {input,candles,history,interval,days,asOf,output}=data;
  assert.deepEqual(clean(feeWindow(input,candles,interval,days,asOf,history)),output);
  console.log("Historical fee proxy reproduced.");
} else throw Error("Unsupported Glacier report");
console.log("Arithmetic comparison only. Source authenticity and funding are outside this check.");
