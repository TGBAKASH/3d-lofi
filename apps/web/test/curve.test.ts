import assert from "node:assert/strict";
import test from "node:test";
import { calculateCase, noShock } from "../src/risk/case.ts";
import { exampleCase } from "./deskFixture.ts";
import { curve, marginTick } from "../src/risk/curve.ts";

const SUI = 1_000_000_000n;

test("a valid final negotiated step has no gap, a single forbidden last order does", () => {
  const data = exampleCase();
  Object.assign(data.ticket, { quantity:"3", outsideCapacity:"3", lotSize:"1" });
  assert.deepEqual(curve(calculateCase(data), undefined).gaps, []);
  Object.assign(data.ticket, { outsideCapacity:"2.1", lotSize:"0.1" });
  const a = calculateCase(data);
  assert.equal(a.allocation(a.maxOutside).reason, "minimum");
  assert.deepEqual(curve(a, undefined).gaps, [{ from: a.maxOutside, to: a.maxOutside }]);
});

test("gap labels match every unfillable step whether caused by missing depth or a minimum", () => {
  const data = exampleCase();
  Object.assign(data.ticket, { quantity:"3", outsideCapacity:"3", lotSize:"0.1" });
  data.source = { kind:"manual", bids:[{ price:"2", size:"2" }] };
  for (const depthHaircutBps of [0, 5000, 10000]) {
    data.shock = { ...noShock, depthHaircutBps };
    const a = calculateCase(data);
    const { gaps } = curve(a, a.allocation(2n*SUI));
    for (let n=0n; n<=a.maxOutside; n+=a.increment) {
      assert.equal(gaps.some(g => n>=g.from && n<=g.to), !a.allocation(n).complete);
    }
  }
});

test("micro-USDC and large signed chart ticks fit a single line on a phone", () => {
  assert.equal(marginTick(0n), "Floor");
  assert.equal(marginTick(2_784_600_000n), "+2.78K");
  for (const sign of [-1n, 1n]) for (let digits=0n; digits<29n; digits++) {
    const label = marginTick(sign*187n*10n**digits);
    assert(label.length<=7,label);
    assert.equal(label[0], sign>0n ? "+" : "-");
  }
  assert.equal(marginTick(-1n), "-1.0e-6");
});
