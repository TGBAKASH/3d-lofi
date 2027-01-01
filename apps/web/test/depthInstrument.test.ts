import test from "node:test";
import assert from "node:assert/strict";
import { calculateCase } from "../src/risk/case.ts";
import { exampleCase } from "./deskFixture.ts";
import { depthColumns, MAX_DEPTH_COLUMNS } from "../src/risk/depth.ts";

test("every grouped price can be isolated with the exact ledger index and split", () => {
  for (const length of [1, 16, 17, 31, 50, 199, 200]) {
    const data = exampleCase();
    data.source = { kind: "manual", bids: Array.from({ length }, (_, i) => ({
      price: String(length-i), size: String(4000+i)+".1",
    })) };
    data.shock = { removeBestLevel: true, withdrawnSUI: "11437.9", depthHaircutBps: 2000 };
    const a = calculateCase(data);
    const route = a.allocation(32_000n * 1_000_000_000n);
    const expected = new Map(route.fills.map(f => [f.index, f.size]));
    let seen = 0;
    for (const group of depthColumns(a, route)) {
      const columns = depthColumns(a, route, MAX_DEPTH_COLUMNS, group);
      assert(columns.length <= MAX_DEPTH_COLUMNS);
      assert.equal(Math.max(...columns.map(c => c.totalHeight)), 1);
      for (const [i, column] of columns.entries()) {
        const row = a.levels[seen]!;
        assert.equal(column.index, i);
        assert.equal(column.start, seen);
        assert.equal(column.end, seen);
        assert.equal(column.first, row.price);
        assert.equal(column.last, row.price);
        assert.equal(column.original, row.original);
        assert.equal(column.size, row.size);
        assert.equal(column.used, expected.get(seen) ?? 0n);
        seen++;
      }
      for (const key of ["original", "size", "used"] as const) {
        assert.equal(columns.reduce((sum, c) => sum + c[key], 0n), group[key]);
      }
    }
    assert.equal(seen, length);
  }
});
