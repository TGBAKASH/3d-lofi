# LOFI CITADEL approval queue

The queue records independent reviews against a shared SUI limit. **Approved means the required reviewers agreed.** The queue never signs, submits, or settles a transfer. A hold reserves capacity in this database only. It does not lock SUI, check a wallet balance, or change Transfer Lab or vault limits. Every successful queue response sets `authorizesExecution` to `false`.

## From team approval to a verified transfer

In configured team mode only, the original maker can choose **Open verified review** on a current approval. The handoff carries the reference, recipient and amount into [Verified transfers](CORE_MODEL_IMPLEMENTATION.md). Sign in to that workspace as the same maker and supply the public sender. Changing the terms cannot reuse the old approval. The verified transfer service compares the original submit command, each review event and command receipt, current mandate, identity, purpose, threshold basis and expiry inside its database transaction. Old approvals without the new event proof remain readable and need a new review under a new reference.

The queue's capacity and the rulebook's spending budget are separate. The approved request retains its own expiry. Its exact payment still needs independent inspection, a principal and gas hold, simulation, human approval and wallet consent. Withdrawal or expiry prevents further authorized wallet action. Any already released wallet bytes leave a pending reservation until the original digest is reconciled. The queue alone never establishes a settlement. In local practice mode the two services are deliberately independent.

## Try a review locally

Use Node.js 24 or later. Run `npm ci` for a fresh checkout, then run these commands from the repository root.

```sh
npm run build
npm run preview:local
```

Open the [practice queue](http://127.0.0.1:5175/#control). This preview always starts an isolated practice API. It ignores team configuration. Restarting the preview resets the exercise. Reloading the browser preserves the queue and returns you to Risk.

1. Select **Maker** under **Practice actor** and choose **New payment**. Enter `OPS-1049`, choose **Validator operations**, enter `31500` SUI, and add a purpose.
2. Check **Reservation preview**. The existing 68,500 SUI hold plus 31,500 SUI reaches 100,000 SUI. The new request needs Risk followed by Treasury. Choose **Submit for review**. Available capacity falls from 371,500 to 340,000 SUI.
3. Switch to **Risk**, open `OPS-1049`, add a decision note, and approve. Repeat as **Treasury**. Verify both approvals under **Activity**. Available capacity stays at 340,000 SUI.
4. Switch to **Auditor** to inspect the record. Return to the originating **Maker** and withdraw with a note to release the reservation.

## Who can do what

Every authenticated team operator can read and export the shared snapshot. **My reviews**, **My requests**, search and status filters only change the visible list.

| Role | Allowed changes |
| --- | --- |
| Maker | Submit to an allowed recipient. Withdraw their own pending or approved request. |
| Risk | Approve or reject when Risk is the next required reviewer. |
| Treasury | Approve or reject when Treasury is next. Treasury gives final approval on every request. |
| Auditor | Read and export only. |

The maker cannot approve or reject their own request. Each reviewer may act only once per request. Give each person a distinct identity. Never share credentials or reassign an operator ID to someone else.

### How reservations work

- The UI takes positive SUI amounts with up to nine decimal places. The API uses integer MIST strings. One SUI equals 1,000,000,000 MIST.
- The server recomputes active reservations inside a SQLite write transaction. A submission must fit the per-request limit and remaining shared capacity. At most 500 requests can be active. A recipient cannot have two active holds for the same amount.
- For the selected recipient, add the new amount to **all pending and approved holds across makers**. At or above `dualAt`, the new request requires Risk then Treasury. Below it, Treasury alone reviews. Each request keeps its original review path.
- The hold starts at submission. Approval does not extend it. Rejection, withdrawal, expiry or policy invalidation releases it. These states are final. Corrections require a new reference.
- The API processes expiry at or after `expiresAt` on the next authenticated queue read or valid command. There is no background expiry job. A visible, connected browser refreshes about every 15 seconds. Check the UTC snapshot time and use **Refresh** before deciding.

## Configure one team

Run the API with `CITADEL_CONTROL_TEAM` supplied as a JSON string in its **server process environment**. The template uses intentionally invalid placeholders. Substitute independently provisioned operator digests and a verified recipient before startup.

```json
{
  "operators": [
    { "id": "m1", "name": "Maker One", "role": "maker", "sha256": "<maker digest>" },
    { "id": "r1", "name": "Risk One", "role": "risk", "sha256": "<risk digest>" },
    { "id": "t1", "name": "Treasury One", "role": "treasury", "sha256": "<treasury digest>" },
    { "id": "a1", "name": "Auditor One", "role": "auditor", "sha256": "<auditor digest>" }
  ],
  "mandate": {
    "version": "OPS-01",
    "limit": "100000000000",
    "perRequest": "80000000000",
    "dualAt": "50000000000",
    "ttlMs": 3600000,
    "recipients": [
      { "name": "Operations", "address": "<verified nonzero Sui address>" }
    ]
  }
}
```

All fields shown are required. Unknown fields fail validation.

| Field | Constraint |
| --- | --- |
| `operators` | At most 128, including all four roles. Unique IDs and digests. IDs match `^[a-z][a-z0-9_-]{0,47}$` and exclude `system`. Names are 1–64 characters. |
| `version` | A 1–32 character label. The server appends a fingerprint of the mandate and ordered operator identities. Use the complete returned version in commands. |
| `limit`, `perRequest`, `dualAt` | Positive decimal strings up to 18446744073709551615 MIST, without leading zeroes. Neither per-request nor dual-review threshold can exceed the shared limit. The example sets 100, 80 and 50 SUI respectively. |
| `ttlMs` | Integer milliseconds from 60,000 through 604,800,000 inclusive. |
| `recipients` | 1–256 entries. Names of 1–64 characters must be unique ignoring case. Addresses use `0x` plus 1–64 hex digits. The server normalizes to lowercase and pads to 64 digits before checking for zero or duplicates. |

### Operator credentials and hosting

1. Provision a separate random 32-byte value per person in a trusted secret manager. Encode it as 64 lowercase hexadecimal characters. Deliver that token privately. Set `sha256` to the lowercase hexadecimal SHA-256 digest of the **64-character token text**, with no newline. Keep raw tokens out of configuration, logs, URLs, notes, exports and source control.
2. With configuration injected, start the API using `npm run start --workspace @citadel/api`. It defaults to `127.0.0.1:8788`. For local development, run `npm run dev -- --host 127.0.0.1` separately and open [the queue](http://127.0.0.1:5173/#control). Set `CITADEL_API_PORT` in both processes if you change the API port.
3. Verify **Team sign in** appears before entering data. An invalid or empty configuration stops API startup. An absent variable selects practice mode, where local callers can switch roles using `x-citadel-practice`. **Keep practice private.** A proxy on the API host can make remote clients appear local.
4. For shared access, serve the built UI and proxy `/api/control` and `/api/verify` under one trusted HTTPS origin. Set `CITADEL_CORS_ORIGIN` to that exact origin. Forward the Authorization header privately and disable credential and body logging. The API provides no TLS termination. Team authentication covers these two routes. Restrict other routes separately. Each workspace clears its own session when the operator leaves.
5. Sign out after use. The browser keeps the token in memory. Sign-out or reload clears local access. Tokens have no automatic expiry. To revoke one, replace its digest and restart the service. Rotating only the digest preserves holds.

## API and audit records

`GET /api/control` without credentials in team mode returns only the mode, sign-in requirement and execution flag. Authenticated requests use `Authorization: Bearer <operator token>`. The server derives the actor and role. Query parameters are rejected.

`POST /api/control` accepts one JSON object with `action`, `policy` and `key`. Set `policy` to the current `mandate.version`. Use a fresh UUID for each new command. Keys allow 16–64 letters, digits, underscores or hyphens.

| Action | Additional fields |
| --- | --- |
| `submit` | `reference` matches `^[A-Z0-9][A-Z0-9/_-]{2,39}$` and stays unique across the database, including closed requests. Include `recipient`, `amount` in MIST and a single-line `purpose` of 5–160 characters. |
| `approve`, `reject`, `withdraw` | Include the payment `id`, current positive integer `version` and a single-line `note` of 5–240 characters. |

Each transition increments the payment version and records a global sequence, UTC milliseconds, actor, action, note, payment ID, version and total MIST held afterward. System events record expiry and invalidation when processed. A refused command can still commit those maintenance events. A database write failure rolls back the transaction.

**Export snapshot** saves `citadel-control.json` with the full returned view, including names, addresses and notes. Protect it as private data. The API returns the latest 500 payments and 500 events plus every active request and its events, newest first. Older closed history can fall outside the view. The file cannot restore the database. Separate event and receipt comparisons protect the handoff from inconsistent payment terms. The queue has no externally anchored audit trail or automatic retention policy.

## Recovery and verification

| Situation | Operator action |
| --- | --- |
| Lost response | Refresh and look up the reference and activity. If necessary, retry the identical API command with the original operator and key. Under the current policy this returns the latest snapshot without duplicating a successful transition. A changed command needs a new key. |
| Conflict or stale view | Refresh and review the current version, capacity and reviewer. A stale decision returns HTTP 409. If the server clock precedes the latest event, correct time synchronization before retrying. |
| Policy or roster edit | Coordinate a restart with one consistent configuration per database. Changes to terms, names, roles or list ordering can change the fingerprint. The next authenticated access invalidates surviving holds under the old policy. Reconcile the system events before resubmitting. |
| Missing or damaged database | Stop the API before further access. A missing file can create a new empty ledger. Preserve the affected files and restore a verified consistent SQLite backup with matching configuration. Reconcile references, sequence numbers and reservations against independent records before reopening. |

Team data defaults to `apps/api/data/control.sqlite`. Keep it on persistent storage with restricted permissions. For a cold backup, stop every writer cleanly, preserve the database and any SQLite sidecar files together, and retain the corresponding configuration securely. Test recovery in isolation. Practice data disappears when the API process stops.

Run the focused checks from the repository root. The browser test needs a current build and a Chromium browser. Tests use isolated fixtures.

```sh
node --test apps/api/test/controlBook.test.ts apps/api/test/control.test.ts
npm run build
npm run test:control
```

See the [wire types](../packages/policy/src/mandate.ts), [API and configuration](../apps/api/src/control.ts), [transaction rules](../apps/api/src/controlBook.ts) and [browser checks](../tools/check-control.mjs). The [team integration check](../tools/check-team-review.mjs) covers the authenticated handoff, advisory disclosure and withdrawal.
