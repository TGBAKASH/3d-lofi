import assert from "node:assert/strict";
import { readFileSync,statSync } from "node:fs";
import { simulate,simulationVersion,strategiesFor } from "@citadel/liquidity/simulation";

const file=process.argv[2];
if(!file||!statSync(file).isFile()||statSync(file).size>1_000_000)throw Error("Specify a Glacier scenario file up to 1 MB.");
const {version,scenario,result,comparison}=JSON.parse(readFileSync(file,"utf8"));
assert.equal(version,simulationVersion);
assert.deepEqual(JSON.parse(JSON.stringify(simulate(scenario))),result);
assert.deepEqual(JSON.parse(JSON.stringify(strategiesFor(scenario))),comparison);
console.log("Opening composition, price path, net results and strategy comparisons reproduced.");
console.log("Arithmetic only. The source of the inputs is unverified.");
