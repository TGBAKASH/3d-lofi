# Architecture

LOFI CITADEL enforces strict separation between **AI/advisory reasoning**, **deterministic security evaluation**, **on-chain Move custody**, and **3D presentation**.

## System Diagram

```mermaid
flowchart TB
    subgraph Browser["Browser Client (@citadel/web)"]
        HUD["District HUD & Operations Mode"]
        Store["Zustand Store (lofi-citadel-v1)"]
        World["3D Citadel (R3F + Blender GLBs + GLSL)"]
        Wallet["Sui Wallet (dApp Kit v3)"]
    end

    subgraph Shared["Shared Deterministic Core (@citadel/policy)"]
        Parser["parseInstruction()"]
        Engine["evaluatePolicy() — 13 Rules"]
        Scenarios["9 Red-Team Attack Scenarios"]
        Canonical["normalizeSuiAddress() + intentFingerprint()"]
    end

    subgraph Backend["Optional Backend (@citadel/api)"]
        REST["HTTP Server (:8787)"]
        AI["AI Provider Adapter (Optional, Advisory Only)"]
        DB["Atomic JSON Archive Store"]
        Walrus["Walrus Testnet Publisher Client"]
    end

    subgraph Chain["Sui Testnet"]
        gRPC["Fullnode gRPC (simulateTransaction, listBalances, getObject)"]
        GQL["GraphQL Indexer (citadel::citadel events)"]
        Move["citadel::citadel Move Vault"]
    end

    HUD --> Parser --> Engine
    Engine --> Store
    Store --> World
    HUD --> Wallet --> gRPC --> Move
    HUD --> GQL
    HUD -.-> REST
    REST --> AI
    REST --> DB
    REST --> Walrus
```

## Trust Boundaries

1. **Untrusted inputs:** Natural-language user instructions, external AI model outputs, and `advisoryClaims` embedded in proposals.
2. **Deterministic decision boundary:** `@citadel/policy` (`evaluatePolicy`) is pure, synchronous, dependency-free, and reproducible in both browser and Node.
3. **Cryptographic custody boundary:** The user's Sui wallet holds private keys and signs every transaction. Neither `@citadel/api` nor AI agents ever receive signing credentials.
4. **On-chain enforcement boundary:** `citadel::citadel` validates owner checks, emergency pause, per-agent dynamic-field grants, per-tx/daily rolling limits, balance sufficiency, and one-shot proposal status on Sui validators.
