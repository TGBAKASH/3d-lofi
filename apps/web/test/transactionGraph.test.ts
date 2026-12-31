import test from "node:test";
import assert from "node:assert/strict";
import { Transaction, TransactionDataBuilder } from "@mysten/sui/transactions";
import { normalizeSuiAddress } from "@mysten/sui/utils";
import { createPtbFixture, type FixtureMode } from "../../../tools/ptb-fixture.mjs";
import {
  checkPtbFinality, checkPtbSimulation, inspectPtb, PTB_INCLUDE,
} from "../../../packages/policy/src/ptb.ts";
import {
  defaultItem, describeNode, graphCoords, graphFilter, graphSource, graphSummary, makeGraphMap,
  pointTitle, shortId, units, type GraphSource, type GraphFilter,
} from "../src/verify/TransactionMap.ts";
import { markerGeometry, ridgeGeometry } from "../src/verify/TransactionArt.ts";

const recipient = normalizeSuiAddress("0x912");
const filters: GraphFilter[] = ["all", "path", "objects", "effects", "flagged"];
const now = () => Date.UTC(2026, 11, 28, 8, 15, 0);

async function payment(amount = "650000000", options: { coins?: bigint[] } = {}) {
  const ledger = createPtbFixture({ now, balance: 12_000_000_000_000_000n, coinBalances: options.coins });
  const { client, sender, state } = ledger;
  const expected = { sender, recipient, amount, epoch: String(state.epoch), network: "testnet", asset: "SUI" };
  const tx = new Transaction();
  tx.setSender(sender);
  tx.setExpiration({ Epoch: expected.epoch });
  const { objects } = await client.listCoins({ owner: sender });
  tx.setGasPayment(objects);
  tx.setGasPrice(state.gasPrice);
  tx.setGasBudget(3_000_000);
  const [coin] = tx.splitCoins(tx.gas, [amount]);
  tx.transferObjects([coin!], recipient);
  const bytes = await tx.build({ client });
  const report = inspectPtb(bytes, expected);
  assert.equal(report.ok, true);
  const observe = async (mode: FixtureMode = "success") => {
    state.simulation = mode;
    return checkPtbSimulation(expected, bytes, await client.simulateTransaction({
      transaction: bytes, include: PTB_INCLUDE, doGasSelection: false, checksEnabled: true,
    }));
  };
  const modify = (mutate: (tx: Transaction) => void) => {
    const altered = Transaction.from(bytes);
    mutate(altered);
    return inspectPtb(new TransactionDataBuilder(altered.getData()).build(), expected);
  };
  return { report, observe, modify, ledger, bytes, expected };
}

function node(source: GraphSource, id: string) {
  const item = source.graph.nodes.find(n => n.id === id);
  assert.ok(item, "missing node " + id);
  return item;
}

function fields(source: GraphSource, id: string) {
  return Object.fromEntries(describeNode(source, node(source, id)).fields);
}

function checkLayout(source: GraphSource) {
  for (const filter of filters) {
    const diagram = makeGraphMap(source, filter);
    assert.equal(diagram.total, source.graph.nodes.length);
    assert.equal(diagram.filter, filter);
    assert.ok(diagram.points.length <= 15);
    assert.ok(diagram.members.length > 15 || diagram.points.length === diagram.members.length);
    assert.deepEqual(diagram.members, source.graph.nodes.filter(n => graphFilter(n, filter)));
    assert.deepEqual(diagram.points.flatMap(p => p.entries.map(n => n.id)).sort(),
      diagram.members.map(n => n.id).sort());
    assert.equal(new Set(diagram.points.map(p => p.id)).size, diagram.points.length);
    const owners = new Map<string, string>();
    for (const p of diagram.points) {
      assert.ok(p.entries.length);
      assert.ok(p.entries.every(n => n.kind === p.kind));
      assert.equal(p.flagged, p.entries.some(n => n.flagged));
      assert.ok(Math.abs(p.column) <= 2 && Math.abs(p.row) <= 1);
      for (const n of p.entries) owners.set(n.id, p.id);
    }
    for (const portrait of [true, false]) {
      const coords = diagram.points.map(p => graphCoords(p, portrait));
      assert.ok(coords.flat().every(Number.isFinite));
      assert.equal(new Set(coords.map(v => v.join(","))).size, diagram.points.length);
    }
    const links = new Map<string, number>();
    for (const e of source.graph.edges) {
      const from = owners.get(e.from), to = owners.get(e.to);
      if (from && to && from !== to) {
        const id = from + "/" + to;
        links.set(id, 1 + (links.get(id) || 0));
      }
    }
    assert.equal(diagram.links.length, links.size);
    assert.deepEqual(new Map(diagram.links.map(l => [l.from + "/" + l.to, l.count])), links);
  }
}

test("SDK payment traces both concrete arguments to the transfer without inventing effects", async () => {
  const { report, expected } = await payment();
  const before = structuredClone(report);
  const source = graphSource(report);
  checkLayout(source);
  assert.equal(source.effects, undefined);
  assert.deepEqual(source.graph.nodes, report.nodes);
  assert.deepEqual(source.graph.edges, report.edges);
  assert.equal(source.graph.nodes.length, 8);
  const all = makeGraphMap(source, "all");
  assert.equal(makeGraphMap(source, "effects").members.length, 0);
  assert.equal(makeGraphMap(source, "flagged").members.length, 0);
  assert.deepEqual(makeGraphMap(source, "path").members.map(n => n.id), [
    "sender", "gas", "command:0", "command:1", "recipient:1",
  ]);
  assert.deepEqual(makeGraphMap(source, "objects").members.map(n => n.id), [
    "gas", "gas:0", "input:0", "input:1",
  ]);
  assert.equal(defaultItem(all.members)?.id, "command:1");
  const transfer = node(source, "command:1");
  assert.equal(graphSummary(source, transfer), "Send 0.65 SUI to " + shortId(recipient) + ".");
  assert.equal(graphSummary(source, node(source, "command:0")), "Split 0.65 SUI from the gas coin.");
  assert.equal(pointTitle(source, node(source, "input:0")), "0.65 SUI");
  assert.equal(fields(source, transfer.id)["Native SUI · MIST"], expected.amount);
  assert.equal(fields(source, transfer.id)["Recipient"], recipient);
  assert.equal(fields(source, transfer.id)["PTB digest"], report.digest);
  assert.equal(fields(source, transfer.id)["Maximum epoch"], expected.epoch);
  assert.equal(fields(source, transfer.id)["Bytes in transaction"], String(report.byteLength));
  assert.equal(fields(source, "gas:0").Digest, report.gasPayments[0]!.digest);
  assert.deepEqual(describeNode(source, transfer).related.map(r => [r.incoming, r.id, r.label]), [
    [true, "command:0", "object · output 0"], [true, "input:1", "destination"],
    [false, "recipient:1", "650000000 MIST"],
  ]);
  assert.deepEqual(report, before);
});

test("paired observations expose precise balances, fees, new owners and the independent checkpoint", async () => {
  const { report, observe, ledger, bytes, expected } = await payment();
  const dry = await observe();
  assert.ok(dry.ok);
  const digest = ledger.seedReceipt();
  const final = checkPtbFinality(expected, bytes, await ledger.client.getTransaction({ digest, include: PTB_INCLUDE }), dry);
  assert.equal(final.matchesSimulation, true);
  for (const effects of [dry, final]) {
    const source = graphSource(report, effects);
    checkLayout(source);
    assert.equal(source.graph.nodes.length, 12);
    assert.equal(makeGraphMap(source, "effects").members.length, 4);
    assert.equal(fields(source, "effect:1")["New owner"], recipient);
    assert.equal(fields(source, "effect:1")["New digest"], effects.objects[1]!.outputDigest);
    assert.equal(fields(source, "effect:1").Observation, effects.phase);
    assert.equal(fields(source, "effect:1").Checkpoint, effects.checkpoint ?? undefined);
    assert.equal(fields(source, "gas")["Net fee · MIST"], "2000000");
    assert.equal(fields(source, "gas")["Rebate · MIST"], effects.gas!.storageRebate);
    assert.equal(fields(source, "sender")["SUI change · MIST"], "-652000000");
    assert.equal(fields(source, "balance:0").Account, recipient);
    assert.equal(pointTitle(source, node(source, "balance:0")), "+0.65 SUI");
    assert.equal(pointTitle(source, node(source, "balance:1")), "-0.652 SUI");
    assert.equal(node(source, "effect:1").flagged, false);
    assert.ok(describeNode(source, node(source, "effect:1")).related.some(r =>
      r.id === "recipient:1" && r.label === "owned by" && !r.incoming));
  }
});

test("one MIST and an amount above Number.MAX_SAFE_INTEGER stay exact in every record panel", async () => {
  for (const [amount, display] of [["1", "0.000000001 SUI"], ["9007199254740993", "9007199.254740993 SUI"]] as const) {
    const { report, observe } = await payment(amount);
    const dry = await observe();
    assert.ok(dry.ok);
    const source = graphSource(report, dry);
    assert.equal(units(amount), display);
    assert.equal(fields(source, "input:0").Value, amount);
    assert.equal(fields(source, "balance:0")["Base units"], amount);
    assert.equal(pointTitle(source, node(source, "input:0")), amount === "1" ? "1 MIST" : "Amount");
    assert.equal(pointTitle(source, node(source, "balance:0")), amount === "1" ? "+1 MIST" : "Balance");
    assert.ok(graphSummary(source, node(source, "input:0")).includes(display));
    assert.ok(graphSummary(source, node(source, "command:1")).includes(display));
    assert.ok(graphSummary(source, node(source, "balance:0")).endsWith("+" + display));
    assert.ok(graphSummary(source, node(source, "balance:1")).includes(units(String(-BigInt(amount) - 2_000_000n))));
  }
});

test("asset and balance discrepancies retain their type and never create a single trusted credit", async () => {
  const { report, observe } = await payment();
  const other = await observe("asset");
  assert.equal(other.ok, false);
  const source = graphSource(report, other);
  assert.equal(pointTitle(source, node(source, "effect:1")), "New object");
  assert.equal(fields(source, "effect:1").Type, "0x2::coin::Coin<0x3::other::OTHER>");
  assert.ok(describeNode(source, node(source, "effect:1")).findings.some(i => i.code === "OBJECT_TYPE"));
  const { balances } = other;
  const repeated = graphSource(report, { ...other, balances: [...balances, balances[0]!] });
  assert.equal(fields(repeated, "recipient:1")["SUI change · MIST"], "Ambiguous · 2 records");
});

test("misdirected output selects the unexpected account and retains the actual ownership edge", async () => {
  const { report, observe } = await payment();
  const wrong = await observe("owner");
  assert.equal(wrong.ok, false);
  const source = graphSource(report, wrong);
  checkLayout(source);
  const flagged = makeGraphMap(source, "flagged");
  assert.equal(flagged.members.length, 5);
  assert.ok(flagged.members.every(n => n.flagged));
  const account = defaultItem(source.graph.nodes)!;
  assert.equal(account.id, "unexpected-account:1");
  assert.equal(defaultItem(flagged.members), account);
  assert.notEqual(account.detail, recipient);
  assert.equal(fields(source, "effect:1")["New owner"], account.detail);
  const info = describeNode(source, account);
  assert.ok(info.findings.some(issue => issue.code === "OBJECT_OWNER"));
  assert.ok(info.related.some(r => r.id === "effect:1" && r.incoming));
  assert.ok(!source.graph.edges.some(e => e.from === "effect:1" && e.to === "recipient:1"));
});

test("each filter omits stale effects and ignores any cached graph on the report", async () => {
  const { report, observe, modify } = await payment();
  const sim = await observe();
  const altered = modify(tx => tx.moveCall({ target: "0x71::demo::inspect", arguments: [] }));
  const source = graphSource({ ...altered, nodes: report.nodes, edges: report.edges }, sim);
  assert.equal(source.effects, undefined);
  assert.equal(makeGraphMap(source, "effects").members.length, 0);
  assert.equal(node(source, "command:2").label, "MoveCall");
  assert.equal(fields(source, "gas")["Net fee · MIST"], undefined);
  assert.equal(fields(source, "recipient:1")["SUI change · MIST"], undefined);
  const empty = graphSource(inspectPtb(new Uint8Array(3)), sim);
  checkLayout(empty);
  assert.equal(empty.effects, undefined);
  assert.deepEqual(empty.graph, { nodes: [], edges: [] });
  assert.equal(defaultItem(empty.graph.nodes), undefined);
});

test("unsupported Move calls expose their full module, function, package and shared access", async () => {
  const { modify } = await payment();
  const changed = modify(tx => tx.moveCall({
    target: "0x1bb::demo::grant_access",
    arguments: [tx.sharedObjectRef({ objectId: "0x6", initialSharedVersion: "1", mutable: true })],
  }));
  const source = graphSource(changed);
  checkLayout(source);
  assert.equal(defaultItem(source.graph.nodes)?.id, "command:2");
  assert.equal(fields(source, "command:2")["Move target"], normalizeSuiAddress("0x1bb") + "::demo::grant_access");
  assert.equal(fields(source, "input:2").Access, "Mutable");
  assert.equal(fields(source, "input:2")["Initial version"], "1");
  assert.equal(fields(source, "package:0").Identifier, normalizeSuiAddress("0x1bb"));
  assert.deepEqual(makeGraphMap(source, "flagged").members.map(n => n.id), ["input:2", "package:0", "command:2"]);
  const markers = makeGraphMap(source, "all").points;
  const call = markers.find(m => m.id === "command:2")!;
  for (const id of ["input:2", "package:0"]) {
    const other = markers.find(m => m.id === id)!;
    assert.equal(other.row, call.row);
    assert.equal(Math.abs(other.column - call.column), 1);
  }
});

test("grouping caps marker count, preserves all records and keeps intra-group dependencies inspectable", async () => {
  const { modify } = await payment();
  for (const count of [1, 2, 3, 70, 250]) {
    const report = modify(tx => {
      let prior = tx.moveCall({ target: "0x1bb::demo::read", arguments: [
        tx.sharedObjectRef({ objectId: "0x6", initialSharedVersion: "1", mutable: false }),
      ] });
      for (let i = 0; i < count; i++) {
        prior = tx.moveCall({ target: "0x" + (i + 40).toString(16) + "::demo::read",
          arguments: [prior, tx.pure.u64(i)] });
      }
    });
    assert.ok(report.decoded);
    const source = graphSource(report);
    const before = structuredClone(source.graph);
    checkLayout(source);
    const all = makeGraphMap(source, "all");
    assert.equal(all.members.length, 11 + count * 3);
    if (count === 1) assert.equal(all.points.length, 14);
    else {
      assert.equal(all.points.length, 12);
      assert.equal(all.points.find(p => p.id === "group:command")?.entries.length, count + 1);
      assert.equal(all.links.find(l => l.from === "group:package" && l.to === "group:command")?.count, count + 1);
      assert.equal(fields(source, "input:3").Value, undefined);
      assert.equal(pointTitle(source, node(source, "input:3")), "Pure input");
      assert.ok(describeNode(source, node(source, "command:3")).related.some(r => r.id === "command:2" && r.incoming));
      assert.equal(all.points.find(p => p.id === "command:1")?.entries.length, 1);
    }
    assert.deepEqual(source.graph, before);
  }
});

test("a failed checkpoint shows only gas effects, with no payment coin or recipient credit", async () => {
  const { report, observe, ledger, expected, bytes } = await payment();
  const dry = await observe();
  const digest = ledger.seedReceipt(undefined, { mode: "failure" });
  const final = checkPtbFinality(expected, bytes, await ledger.client.getTransaction({ digest, include: PTB_INCLUDE }), dry);
  const source = graphSource(report, final);
  assert.equal(final.status, "failed");
  assert.ok(final.verified && !final.ok);
  assert.equal(fields(source, "recipient:1")["SUI change · MIST"], undefined);
  assert.deepEqual(makeGraphMap(source, "effects").members.map(n => n.label), ["Gas coin update", "Balance change"]);
  assert.equal(fields(source, "sender")["SUI change · MIST"], "-2000000");
  assert.ok(makeGraphMap(source, "effects").members.every(n => n.flagged));
});

test("multiple gas references, consumed coins and signed storage rebates retain their own evidence", async () => {
  const { report, observe } = await payment("550000000", { coins: [300000000n, 350000000n] });
  const dry = await observe("credit");
  assert.ok(dry.ok);
  const source = graphSource(report, dry);
  checkLayout(source);
  assert.equal(fields(source, "gas")["Selected coins"], "2");
  assert.equal(fields(source, "gas")["Net fee · MIST"], "-100000");
  assert.ok(graphSummary(source, node(source, "gas")).includes("-0.0001 SUI"));
  assert.equal(pointTitle(source, node(source, "effect:1")), "Merged coin");
  assert.equal(fields(source, "effect:1").Operation, "Deleted");
  assert.ok(source.graph.edges.some(e => e.from === "gas:1" && e.to === "effect:1"));
  assert.equal(fields(source, "effect:1")["New owner"], undefined);
});

test("marker and landscape geometries are finite, bounded and independent of any remote asset", async () => {
  const { report, observe, modify } = await payment();
  const examples = [
    graphSource(report, await observe()),
    graphSource(modify(tx => tx.moveCall({ target: "0x1bb::demo::inspect", arguments: [
      tx.sharedObjectRef({ objectId: "0x6", initialSharedVersion: "1", mutable: true }),
    ] }))),
  ];
  const geometries = [ridgeGeometry(false), ridgeGeometry(true),
    ...examples.flatMap(source => makeGraphMap(source, "all").points.map(p => markerGeometry(p)))];
  for (const geometry of geometries) {
    const vertices = geometry.getAttribute("position").count;
    assert.ok(vertices > 0 && vertices % 3 === 0 && vertices / 3 < 1500);
    for (const name of ["position", "normal", "color"]) {
      const attribute = geometry.getAttribute(name);
      assert.equal(attribute.count, vertices);
      assert.ok(attribute.array.every(Number.isFinite));
    }
    assert.ok(geometry.boundingSphere && Number.isFinite(geometry.boundingSphere.radius));
    geometry.dispose();
  }
});
