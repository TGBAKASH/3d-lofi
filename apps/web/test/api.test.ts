import assert from "node:assert/strict";
import { test } from "node:test";
import { apiStatus, offline, safeReceiptUrl } from "../src/lib/api.ts";

const health = {
  ok: true, service:"lofi-citadel-api", network:"testnet",
  ai:{ configured:true, mode:"external-openai-compatible", model:"example-model", origin:"https://advisory.example" },
  walrus:{ receiptSchema:"citadel-receipt/v1", requiresConfirmation:true,
    publisher:"https://publisher.example",aggregator:"https://aggregator.example" },
};

test("reject an unknown API, network or receipt contract before enabling record uploads",()=>{
  for (const r of [
    null, [], {}, { ...health, ok:false },{ ...health,service:"other-api" },{ ...health,network:"mainnet" },
    { ...health, ai:{...health.ai,mode:"unknown"} },
    { ...health, walrus:{...health.walrus,requiresConfirmation:false} },
    { ...health, walrus:{...health.walrus,receiptSchema:"other"} },
  ]) assert.equal(apiStatus(r),offline);
  assert.deepEqual(apiStatus(health),{
    online:true, ai:{model:"example-model",origin:"https://advisory.example"},
    walrus:{publisher:"https://publisher.example",aggregator:"https://aggregator.example"},
  });
});

test("only show identified providers and never display a URL path or credentials",()=>{
  for(const url of [false,0,{},[],null,"","http://provider.example","https://provider.example/key",
    "https://provider.example?name=a","https://provider.example/#a","https://user@provider.example"]) {
    const a = apiStatus({...health,ai:{...health.ai,origin:url},walrus:{...health.walrus,publisher:url}});
    assert.deepEqual(a,{online:true,ai:null,walrus:null});
    assert.equal(apiStatus({...health,walrus:{...health.walrus,aggregator:url}}).walrus,null);
  }
  for(const model of [undefined,false,"","name with spaces","x".repeat(129)]) {
    assert.equal(apiStatus({...health,ai:{...health.ai,model}}).ai,null);
  }
  assert.equal(apiStatus({...health,ai:{...health.ai,configured:false}}).ai,null);
  assert.equal(apiStatus({...health,ai:{...health.ai,mode:"deterministic-local"}}).ai,null);
  const local = "http://127.0.0.1:7000";
  assert.equal(apiStatus({...health,ai:{...health.ai,origin:local}}).ai?.origin,local);
  assert.equal(apiStatus({...health,walrus:{...health.walrus,aggregator:local}}).walrus,null);
});

test("receipt retrieval requires HTTPS and the exact confirmed 43-character identifier",()=>{
  const blob = "X".repeat(43), host = "https://aggregator.example";
  const url = host + "/v1/blobs/" + blob;
  assert.equal(safeReceiptUrl(url,blob)?.href,url);
  assert.equal(safeReceiptUrl(host+"/service/v1/blobs/"+blob,blob)?.origin,host);
  for (const change of [url.replace("https:","http:"),url.replace("//","//user@"),url+"/extra",
    url+"?key=1",url+"#fragment",url.replace(blob, "Y".repeat(43)),{},false,null]) {
    assert.equal(safeReceiptUrl(change,blob),null);
  }
  for (const id of [[],[blob],{},null,123,blob+"X",blob.slice(1)]) assert.equal(safeReceiptUrl(url,id),null);
});
