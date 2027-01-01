import assert from "node:assert/strict";
import test from "node:test";
import type { DeskCase } from "../src/risk/case.ts";
import { exampleCase } from "./deskFixture.ts";
import { compareCases, evaluatePin, repricePin } from "../src/risk/compare.ts";

const sample = exampleCase();
const pin = evaluatePin(sample)!;

test("a lower floor can turn failure into a pass without changing the sale proceeds", () => {
  const data = exampleCase();
  data.ticket.maximumLossBps = "120";
  const live = evaluatePin(data)!;
  assert(!pin.route.passes && live.route.passes);
  const { delta, edits, changed } = compareCases(pin, live);
  assert.deepEqual(delta, { net: 0n, floor: -2_000_000_000n, margin: 2_000_000_000n, againstPin: -1_709_300_000n });
  assert.deepEqual(edits, [{ label:"Loss tolerance · bp", before:"100", after:"120" }]);
  assert.equal(changed, 0);
});

test("at the same size, changes in proceeds and floor reconcile exactly to a millionth", () => {
  const data = exampleCase();
  data.allocation = "32000";
  data.ticket.fixedCostUSDC = "20.000001";
  data.ticket.referencePrice = "2.000000000001";
  const current = evaluatePin(data)!;
  const { delta } = compareCases(pin, current);
  assert.deepEqual(delta, { net: 1_725_759_999n, floor: 1n, margin: 1_725_759_998n, againstPin: 16_459_999n });
  assert.equal(delta!.margin, current.route.margin! - pin.route.margin!);
  assert.equal(compareCases(current, pin).delta!.margin, -delta!.margin);
});

test("changed depth is compared at the pinned terms, independently of the new ticket", () => {
  const next: DeskCase = { ...exampleCase(), source: {kind:"manual",bids:[
    { price:"1.99", size:"500000" }, { price:"2", size:"200000" },
  ]}};
  next.ticket.quantity = "1000000";
  next.ticket.fixedCostUSDC = "0";
  next.shock.removeBestLevel = false;
  const live = evaluatePin(next)!;
  const {delta, changed, sameSize} = compareCases(pin,live);
  assert.equal(changed, 7);
  assert(!sameSize);
  assert.equal(delta, null);
  const repriced = repricePin(pin, next.source)!;
  assert.equal(repriced.net, 993_985_000_000n);
  assert.equal(repriced.unfilled, 0n);
  assert.equal(live.route.unfilled, 300_000_000_000_000n);
  assert.equal(pin.route.net, 988_290_700_000n);
});

test("a changed size, incomplete fill or invalid input suppresses misleading deltas", () => {
  const smaller = exampleCase();
  smaller.ticket.quantity = "400000";
  const less = evaluatePin(smaller)!;
  assert(less.route.complete);
  assert.equal(compareCases(pin, less).delta, null);
  const shallow = exampleCase();
  shallow.shock.depthHaircutBps = 10000;
  const noFill = evaluatePin(shallow)!;
  assert.equal(compareCases(noFill, pin).delta, null);
  assert.equal(compareCases(pin, noFill).delta, null);
  assert.equal(evaluatePin({...sample, allocation:"0.3"}), undefined);
});

test("equivalent prices, reordered bids, duplicate rows and decimal formatting do not count as changes", () => {
  const data = exampleCase();
  data.source = {kind:"manual", bids:[...data.source.bids.slice(1).reverse(),
    {price:"2.00", size:"180000"}, {price:"2", size:"20000"}]};
  data.ticket.referencePrice = "2.0000";
  data.ticket.maximumLossBps = "0100";
  const {edits, changed, delta} = compareCases(pin, evaluatePin(data)!);
  assert.deepEqual(edits, []);
  assert.equal(changed, 0);
  assert.equal(delta!.net, 0n);
});

test("changed bids are exact, sorted by price and independent of shocks and duplicate rows", () => {
  const a = exampleCase(), b = exampleCase();
  a.source = {kind:"manual", bids:[
    {price:"2.000000000001",size:"0.1"}, {price:"2",size:"1.2"}, {price:"1.5",size:"500000"},
  ]};
  b.source = {kind:"manual", bids:[
    {price:"2",size:"0.1"}, {price:"1.5",size:"500000.0"}, {price:"2.0",size:"1"},
    {price:"3",size:"1"}, {price:"1.4",size:"10000"},
  ]};
  b.shock.depthHaircutBps = 10_000;
  b.shock.removeBestLevel = false;
  const left = evaluatePin(a)!, right = evaluatePin(b)!;
  const { bids, changed } = compareCases(left, right);
  assert.equal(changed, 4);
  assert.deepEqual(bids, [
    {price:3_000_000_000_000n, before:0n, after:1_000_000_000n, kind:"Added"},
    {price:2_000_000_000_001n, before:100_000_000n, after:0n, kind:"Removed"},
    {price:2_000_000_000_000n, before:1_200_000_000n, after:1_100_000_000n, kind:"Resized"},
    {price:1_400_000_000_000n, before:0n, after:10_000_000_000_000n, kind:"Added"},
  ]);
  assert.deepEqual(compareCases(right, left).bids, bids.map(({price, before, after, kind}) => ({
    price, before:after, after:before, kind: kind==="Added" ? "Removed" : kind==="Removed" ? "Added" : kind,
  })));
});

test("disjoint full books retain all 400 changes at maximum price precision", () => {
  const book = (offset: number) => {
    const data = exampleCase();
    data.source = {kind:"manual", bids:Array.from({length:200}, (_,i) => ({
      price:"999999999999." + (999999999999 - i * 2 - offset), size:"18446744073.7",
    }))};
    return evaluatePin(data)!;
  };
  const {bids} = compareCases(book(0), book(1));
  assert.equal(bids.length, 400);
  assert(bids.every((row, i) => row.price === 10n ** 24n - 1n - BigInt(i) &&
    row.kind === (i % 2 ? "Added" : "Removed")));
  assert.equal(bids.reduce((sum, row) => sum + row.after - row.before, 0n), 0n);
});
