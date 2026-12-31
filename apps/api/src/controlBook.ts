import { createHash, randomUUID } from "node:crypto";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { DatabaseSync } from "node:sqlite";
import type { Actor, ControlCommand, ControlEvent, ControlSnapshot, Mandate, Payment } from "../../../packages/policy/src/mandate.ts";
import { ApiError } from "./http.ts";

type BookView = Pick<ControlSnapshot, "payments" | "events" | "held">;
type Submission = Extract<ControlCommand, { action: "submit" }>;
type Reservations = { held: bigint; forRecipient: bigint; count: number };
const system: Actor = { id: "system", name: "Control book", role: "auditor" };

function submit(actor: Actor, mandate: Mandate, now: number, command: Submission, reserved: Reservations): Payment {
  if (actor.role !== "maker") throw new ApiError(403, "Only makers can submit requests.");
  if (!mandate.recipients.some(r => r.address === command.recipient)) {
    throw new ApiError(403, "This recipient is outside the mandate.");
  }
  if (!/^[1-9]\d*$/.test(command.amount)) throw new ApiError(400, "Enter a positive whole number of MIST.");
  const amount = BigInt(command.amount);
  if (amount > BigInt(mandate.perRequest)) throw new ApiError(400, "Amount exceeds the per-request limit.");
  if (reserved.count >= 500) throw new ApiError(409, "There are already 500 active requests.");
  if (reserved.held + amount > BigInt(mandate.limit)) throw new ApiError(409, "Insufficient unreserved capacity.");
  // Splitting a payment across requests or makers cannot bypass risk review.
  // Existing requests keep their original approval requirements.
  const dual = reserved.forRecipient + amount >= BigInt(mandate.dualAt);
  return {
    id: randomUUID(), reference: command.reference.trim().toUpperCase(), purpose: command.purpose,
    recipient: command.recipient, amount: command.amount, maker: actor, createdAt: now,
    reviewBasis: { recipientHeldBefore: String(reserved.forRecipient), dualAt: mandate.dualAt },
    expiresAt: now + mandate.ttlMs, policy: mandate.version, version: 1, status: "pending",
    required: dual ? ["risk", "treasury"] : ["treasury"], approvals: [],
  };
}

function review(actor: Actor, payment: Payment, command: Exclude<ControlCommand, Submission>): Payment {
  if (payment.version !== command.version) throw new ApiError(409, "Request changed. Refresh before reviewing.");
  if (payment.status !== "pending" && payment.status !== "approved") {
    throw new ApiError(409, "This request is closed.");
  }
  const next = { ...payment, version: payment.version + 1 };
  if (command.action === "withdraw") {
    if (actor.role !== "maker" || actor.id !== payment.maker.id) {
      throw new ApiError(403, "Only the originating maker can withdraw this request.");
    }
    return { ...next, status: "withdrawn" };
  }
  if (payment.status !== "pending") throw new ApiError(409, "This request is already approved.");
  if (payment.required[payment.approvals.length] !== actor.role ||
      payment.maker.id === actor.id || payment.approvals.some(a => a.id === actor.id)) {
    throw new ApiError(403, "Only the next independent reviewer may approve or reject.");
  }
  if (command.action === "reject") return { ...next, status: "rejected" };
  if (command.action !== "approve") throw new ApiError(400, "Unknown action.");
  const approvals = [...payment.approvals, actor];
  return { ...next, approvals, status: approvals.length === payment.required.length ? "approved" : "pending" };
}

// Bind holds to the terms as well as the version. A configuration edit that
// accidentally reuses a version must never keep an old approval alive.
export function mandateTerms(m: Mandate) {
  return JSON.stringify([m.version, m.limit, m.perRequest, m.dualAt, m.ttlMs,
    m.recipients.map(r => [r.address, r.name]).sort()]);
}

/** Cross-check a command receipt, reviewer event, exact policy and payment
 * snapshot. This detects isolated storage edits, not a rewrite of the database. */
export function controlProof(p: Payment, terms: string, event: Omit<ControlEvent, "seq">, command: string) {
  const actor = (a: Actor) => [a.id, a.name, a.role];
  const material = [
    "team-review-v1", terms, command, p.id, p.reference, p.purpose, p.recipient, p.amount, actor(p.maker),
    p.createdAt, p.expiresAt, p.policy, p.version, p.reviewBasis?.recipientHeldBefore, p.reviewBasis?.dualAt,
    p.status, p.required, p.approvals.map(actor), event.at, actor(event.actor), event.action,
    event.note, event.id, event.version, event.heldAfter,
  ];
  return createHash("sha256").update(JSON.stringify(material)).digest("hex");
}

export function openControlBook(path: string) {
  if (path !== ":memory:") mkdirSync(dirname(path), { recursive: true });
  const db = new DatabaseSync(path, { timeout: 5000 });
  try {
    db.exec(`
      PRAGMA synchronous = FULL;
      CREATE TABLE IF NOT EXISTS payments (
        seq INTEGER PRIMARY KEY,
        data TEXT NOT NULL CHECK(json_valid(data)),
        terms TEXT NOT NULL,
        id TEXT AS (data ->> 'id') NOT NULL UNIQUE,
        reference TEXT AS (data ->> 'reference') NOT NULL UNIQUE,
        active INTEGER AS ((data ->> 'status') IN ('pending', 'approved')) NOT NULL
      ) STRICT;
      CREATE INDEX IF NOT EXISTS active_payments ON payments(active, seq);
      CREATE UNIQUE INDEX IF NOT EXISTS active_recipients
        ON payments((data ->> 'recipient'), (data ->> 'amount')) WHERE active = 1;
      CREATE TABLE IF NOT EXISTS events (
        seq INTEGER PRIMARY KEY, data TEXT NOT NULL CHECK(json_valid(data))
      ) STRICT;
      CREATE INDEX IF NOT EXISTS payment_events ON events((data ->> 'id'));
      CREATE TABLE IF NOT EXISTS receipts (
        actor TEXT NOT NULL, key TEXT NOT NULL, command TEXT NOT NULL, PRIMARY KEY(actor, key)
      ) STRICT;
      CREATE INDEX IF NOT EXISTS submission_receipts ON receipts(actor, (command ->> 'reference'))
        WHERE command ->> 'action' = 'submit';
      CREATE INDEX IF NOT EXISTS decision_receipts ON receipts(actor, (command ->> 'id'), (command ->> 'version'))
        WHERE command ->> 'action' = 'approve';
    `);
  } catch (error) {
    db.close();
    throw error;
  }
  const live = db.prepare("SELECT data, terms FROM payments WHERE active = 1 ORDER BY seq");
  const find = db.prepare("SELECT data FROM payments WHERE id = ?");
  const reference = db.prepare("SELECT 1 FROM payments WHERE reference = ?");
  const duplicate = db.prepare(`SELECT 1 FROM payments WHERE active = 1
    AND data ->> 'recipient' = ? AND data ->> 'amount' = ?`);
  const insert = db.prepare("INSERT INTO payments(data, terms) VALUES (?, ?)");
  const update = db.prepare("UPDATE payments SET data = ? WHERE id = ?");
  const append = db.prepare("INSERT INTO events(data) VALUES (?)");
  const receipt = db.prepare("SELECT command FROM receipts WHERE actor = ? AND key = ?");
  const remember = db.prepare("INSERT INTO receipts(actor, key, command) VALUES (?, ?, ?)");
  const recentPayments = db.prepare(`
    SELECT data FROM payments WHERE active = 1 OR seq IN
      (SELECT seq FROM payments ORDER BY seq DESC LIMIT 500) ORDER BY seq DESC`);
  const recentEvents = db.prepare(`
    SELECT seq, data FROM events WHERE data ->> 'id' IN (SELECT id FROM payments WHERE active = 1)
      OR seq IN (SELECT seq FROM events ORDER BY seq DESC LIMIT 500) ORDER BY seq DESC`);
  const last = db.prepare("SELECT data ->> 'at' AS at FROM events ORDER BY seq DESC LIMIT 1");

  function run(actor: Actor, mandate: Mandate, now: number, command?: ControlCommand): BookView {
    // Serialize readers that may expire holds with new reservations, even if
    // another worker has an independent connection to this file.
    db.exec("BEGIN IMMEDIATE");
    try {
      if (!Number.isSafeInteger(now) || now < Number(last.get()?.at ?? 0)) {
        throw new ApiError(409, "Server clock precedes recorded activity. Check the clock before continuing.");
      }
      const policy = mandateTerms(mandate);
      const active = live.all().map(row => ({ payment: JSON.parse(String(row.data)) as Payment, terms: row.terms }));
      let held = active.reduce((sum, { payment }) => sum + BigInt(payment.amount), 0n);
      let count = 0, forRecipient = 0n;

      function record(payment: Payment, by: Actor, action: ControlEvent["action"], note: string, receipt?: string) {
        if (action === "submit") {
          held += BigInt(payment.amount);
          insert.run(JSON.stringify(payment), policy);
        } else {
          if (action !== "approve") held -= BigInt(payment.amount);
          update.run(JSON.stringify(payment), payment.id);
        }
        const event: Omit<ControlEvent, "seq"> = {
          at: now, actor: by, action, note, id: payment.id, version: payment.version, heldAfter: String(held),
        };
        if (receipt) event.proof = controlProof(payment, policy, event, receipt);
        append.run(JSON.stringify(event));
      }

      for (const entry of active) {
        const p = entry.payment;
        if (now >= p.expiresAt) {
          record({ ...p, status: "expired", version: p.version + 1 }, system, "expire", "Reservation expired.");
        } else if (entry.terms !== policy) {
          record({ ...p, status: "invalidated", version: p.version + 1 }, system, "invalidate", "Mandate changed.");
        } else {
          count++;
          if (command?.action === "submit" && p.recipient === command.recipient) forRecipient += BigInt(p.amount);
        }
      }

      function apply(c: ControlCommand) {
        if (c.policy !== mandate.version) throw new ApiError(409, "Mandate changed. Refresh before continuing.");
        // The wire format is flat. Sorting its fields makes JSON member order immaterial.
        const signature = JSON.stringify(c, Object.keys(c).sort());
        const previous = receipt.get(actor.id, c.key);
        if (previous) {
          if (previous.command !== signature) throw new ApiError(409, "This retry key belongs to a different action.");
          return;
        }
        if (c.action === "submit") {
          const payment = submit(actor, mandate, now, c, { held, count, forRecipient });
          if (reference.get(payment.reference)) throw new ApiError(409, "This reference has already been used.");
          if (duplicate.get(payment.recipient, payment.amount)) {
            throw new ApiError(409, "A request for this recipient and amount is already reserved.");
          }
          record(payment, actor, "submit", c.purpose, signature);
        } else {
          const row = find.get(c.id);
          if (!row) throw new ApiError(404, "Request not found.");
          const payment = JSON.parse(String(row.data)) as Payment;
          if (payment.policy !== mandate.version) throw new ApiError(409, "This request belongs to a previous mandate.");
          record(review(actor, payment, c), actor, c.action, c.note, signature);
        }
        remember.run(actor.id, c.key, signature);
      }

      // A stale command cannot undo the clock or reinstate an old mandate.
      // Commit maintenance alone on refusal. Storage faults roll everything back.
      if (command) {
        db.exec("SAVEPOINT command");
        try { apply(command); }
        catch (error) {
          if (error instanceof ApiError) db.exec("ROLLBACK TO command; COMMIT");
          throw error;
        }
      }
      const view: BookView = {
        held: String(held),
        payments: recentPayments.all().map(row => JSON.parse(String(row.data))),
        events: recentEvents.all().map(row => ({ ...JSON.parse(String(row.data)), seq: Number(row.seq) })),
      };
      db.exec("COMMIT");
      return view;
    } catch (error) {
      if (db.isTransaction) db.exec("ROLLBACK");
      throw error;
    }
  }
  return { run, close: () => db.close() };
}
