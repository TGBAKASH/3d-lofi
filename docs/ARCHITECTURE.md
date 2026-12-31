# Architecture

LOFI CITADEL uses the [verified transaction controller](CORE_MODEL_ARCHITECTURE.md) for signing eligibility. The API is required for Verified transfers and team approvals. Rehearsals, independent byte inspection, private file comparison and manual sale studies can run locally. The [implementation map](CORE_MODEL_IMPLEMENTATION.md) identifies the input and output contracts, evidence and tests.

## System Diagram

```mermaid
flowchart TB
    subgraph Browser["Browser Client (@citadel/web)"]
        HUD["Transfer Lab and Operations"]
        Desk["Execution desk · read only"]
        Queue["Approval queue · CSV comparison in memory"]
        Store["Policy, history and evidence"]
        Review["Local transfer rehearsal and historical receipt checks"]
        Verify["Verified transfers · consent and exact byte comparison"]
        World["3D Citadel (R3F + Blender GLBs + GLSL)"]
        Wallet["Sui Wallet (dApp Kit v3)"]
    end

    subgraph Shared["Shared Deterministic Core (@citadel/policy)"]
        Parser["parseInstruction()"]
        Engine["evaluatePolicy() · local practice rules"]
        Rules["evaluateRules() · versioned service rulebook"]
        Inspect["Canonical PTB, five specialists and effect comparison"]
        Forecast["projectTransfers() and compareStages()"]
        Sale["analyzeSaleRisk() · book, provider, staging and pool studies"]
        Scenarios["9 Red-Team Attack Scenarios"]
        Canonical["normalizeSuiAddress() + intentFingerprint()"]
    end

    subgraph Backend["Local or authenticated team service (@citadel/api)"]
        REST["Local API · 127.0.0.1 port 8788"]
        Market["Market snapshot reader"]
        AI["AI Provider Adapter (Optional, Advisory Only)"]
        DB["Atomic JSON Archive Store"]
        Controls["Operator identity and mandate"]
        Book["SQLite reservations and audit events"]
        VerifyAPI["Verification lifecycle and Testnet adapter"]
        Walrus["Walrus Testnet Publisher Client"]
    end

    subgraph Chain["Sui Testnet"]
        gRPC["Fullnode gRPC (simulateTransaction, listBalances, getObject)"]
        GQL["GraphQL Indexer (citadel::citadel events)"]
        Move["citadel::citadel Move Vault"]
    end

    HUD --> Parser --> Engine
    Scenarios --> Engine
    Canonical --> Engine
    Store --> Forecast --> Engine
    HUD --> Forecast
    Forecast --> World
    HUD --> Review
    Review --> Engine
    Review --> Store
    Store --> World
    Review --> gRPC
    Review -.->|new instruction only| Verify
    Verify -->|approved bytes| Wallet
    Wallet -->|user signature| Verify
    Verify -->|GET and POST /api/verify| VerifyAPI
    VerifyAPI --> Inspect
    VerifyAPI --> Rules
    VerifyAPI --> Book
    VerifyAPI -->|simulate, submit once, check receipt| gRPC
    VerifyAPI -.->|optional categories| AI
    Verify -->|local evidence| World
    HUD -->|read or simulate| gRPC
    gRPC -->|older vault state| Move
    HUD --> GQL
    HUD -.-> REST
    Queue -->|GET and POST /api/control| Controls
    Controls --> Book
    REST --> AI
    REST --> DB
    REST --> Walrus
    Desk --> Sale
    Desk -.->|optional GET| Market
    Market -.-> Public["Public SUI/USDC books and trades"]
```

## Data lifecycle

| State | Lifetime | Guardrail |
| --- | --- | --- |
| Transfer drafts, cursor, one undo and side-by-side schedule | Current tab in memory | Recompute the forecast after undo. No hypothetical spend enters the ledger. |
| Explicitly saved plans | Up to 12 copies in `lofi-citadel-plans-v1` or a private JSON file | Validate again on load and re-evaluate with current rules. Browser collection changes require Web Locks. |
| Local policy, evidence, replay log and spend | Browser origin, `lofi-citadel-v1` | Keep 120 recent reviews and older unresolved wallet requests. Rolling spend retention is independent of the evidence list. Divergent or unreadable history has a [recovery path](../apps/web/src/lib/ledgerRecovery.ts). |
| Local simulation and rehearsal acknowledgment | Tab memory | Browser rehearsals do not provide wallet authority. |
| Verified payment, policy history, unsigned bytes and holds | Service SQLite | A 90-second observation window, 120-second simulation maximum and any earlier expiry apply. Uncertain wallet outcomes preserve pending capacity. |
| Wallet signature | Tab memory until submit, exit, sign-out or expiry | Required again for the separate submit command. The service verifies it without storing it. |
| Exported review | Private download | The file checker reproduces transaction fields and retained arithmetic. Full policy replay needs the original journal. |
| Active sale, pinned comparison and walkthrough backup | Tab memory | Print and JSON export include only the chosen active case. Recompute imported files from inputs. |
| Optional API archive | Single local process writing an atomic JSON file, up to 500 records | Client-submitted evidence is a report. A copied record cannot establish an observed chain result. |
| Team payment queue | SQLite database per team, or process memory in practice | The service serializes holds, versions, retry keys and activity. It cannot sign a transaction. |
| Operator access and reconciliation file | In memory while a queue session is open | A change of operator clears the local comparison. Register inputs stay in this tab. Downloads are private copies. |

## Shared review path

The [queue](../apps/web/src/control/ControlRoom.tsx) has its own route and API. The [service](../apps/api/src/control.ts) derives the acting identity and applicable mandate on the server. The [book](../apps/api/src/controlBook.ts) checks active reservations inside a SQLite transaction, including time-based releases. Each new request records the prior amount held for its recipient and the applicable dual-review threshold. That calculation survives a later withdrawal or mandate change.

The [register comparison](../apps/web/src/control/register.ts) groups expected obligations by business reference and compares them to all pending and approved holds. A new server snapshot triggers a fresh comparison. A register comparison cannot change a hold, trigger a wallet request or serve as proof of settlement. Authenticated makers can open a corresponding verified review from a current team approval. The journal checks the command receipts and terms inside the same write transaction. See [operating instructions](APPROVAL_QUEUE.md).

## Transfer path

1. The [projection reader](../apps/web/src/lib/projection.ts) builds independent time slices for the 24-hour window. [Staged schedules](../packages/policy/src/stages.ts) account for earlier hypothetical payments. The Gate clock and the HTML timeline share the cursor and selected row.
2. Tribunal evaluates one selected payment now using browser history. A [temporary comparison](../apps/web/src/lib/handoff.ts) explains why the forecast can differ. An edited instruction gets a fresh ID, nonce and review. Advisory text never grants authority.
3. The [Execution panel](../apps/web/src/components/ExecutionPanel.tsx) can pass terms to the [verified review](../apps/web/src/verify/Verification.tsx). The service constructs the exact transfer, inspects its bytes, evaluates specialist and policy evidence, reserves capacity and simulates. The maker reviews the digest and actual effects before requesting a separate wallet action. [Submission and recovery](CORE_MODEL_ARCHITECTURE.md) require the journal and pinned Testnet adapter.
4. Archive can request a Testnet lookup by digest. A fresh response must also reconcile the direct commands, gas, balance changes, checkpoint and time. The user can record a matching result once. A recovered payment uses its checkpoint timestamp. Looking up a receipt never resubmits the payment.
5. [Vault estimates](../apps/web/src/lib/vaultCapacity.ts) use separate observations of Testnet state and the [local Move rules](MOVE_BEHAVIOR.md). Public grant metadata supports historical estimates only. Local source additionally binds the owner, policy and current grant, and counts shared and individual spending. All app vault actions stop at simulation. Direct transfers bypass vault custody.

## Sale path

The [desk](../apps/web/src/risk/RiskDesk.tsx) accepts example bids, manual rows, local replay and an optional public snapshot. The [API reader](../apps/api/src/market.ts) requests only fixed public market data. The operator’s prices, sizes, outside terms and pinned case stay in the browser. See [market provenance](MARKET_SOURCES.md).

The [calculation](../packages/policy/src/executionCapacity.ts) groups equal prices, applies shocks in order and evaluates feasible splits with integer arithmetic. Quantities use MIST, quotes use trillionths of a USDC per SUI, and proceeds use millionths of a USDC. It rounds the floor up and aggregate proceeds down. An incomplete fill has no net or margin. Each [price-removal test](../packages/policy/src/depthResilience.ts) starts from the same stressed book.

The [comparison](../apps/web/src/risk/compare.ts) holds the pinned mandate fixed for a separate calculation on the new book. The main proceeds comparison requires equal quantities and complete fills. The margin change equals the change in net proceeds less the change in the required floor. A single pass through both sorted books compares original sizes before shocks, preserving up to 400 distinct price changes. The 16-column overview groups display values only. Exact ledger prices remain selectable in 2D and 3D.

The [extended sale study](SALE_DESK_RISK.md) adds withdrawal bounds, manually attributed provider groups, price and partial-fill stresses, tolerance crossings, optional holder exposure, staged depth replenishment and constant-product pool sensitivity.

## Local services

Vite serves the web app on port 5173. The development proxy and API default to 8788 and both honor `CITADEL_API_PORT`. Verify the service name `lofi-citadel-api` at `/api/health`. The [browser fixture](../tools/browser-fixture.mjs) gives each production suite a temporary API archive and isolated ports. Its default network rules allow only fixture activity and local reads.
