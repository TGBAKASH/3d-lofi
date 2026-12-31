# Glacier architecture

## Boundaries

One Vite app and one Node HTTP service. No new exchange, wallet service, authentication database or Move deployment. The existing hash router loads the liquidity workspace. Wallet identity, public market context and a user-controlled watch address are separate inputs. A selected pool or position carries through discovery, yield, scenarios, Guardian and action review.

- `packages/liquidity/src` is a shared workspace for canonical observations, decimal math, yield, ranges, rules, portfolio accounting, lending and transaction constraints. No React, environment secrets or signing authority.
- `apps/api/src/liquidity` composes protocol adapters, verified Move types, bounded HTTPS, GraphQL and gRPC reads. Entry is through the existing server's origin and HTTP checks. Separate reads can succeed independently. One venue failure must not erase other providers or prevent local scenarios.
- `apps/web/src/liquidity` consumes normalized observations, runs the shared deterministic analysis and renders typed forms, evidence, charts and wallet interactions. Existing Sale Desk and verified payment routes retain their previous purpose. The only wallet signing authority belongs to the user.
- Public observations use a separate local SQLite file. Indexed time buckets suppress redundant samples. Wallet observations and watch preferences belong to the user's browser, with bounded retention and clear controls. Never equate a local watch with authenticated ownership.
- Open-session monitoring refreshes observations without creating hosted jobs. Describe monitoring scope and last observation in the UI. Long gaps remain gaps. Private history must not be published to the shared market API.

## Fault handling

A provider URL is fixed in code or validated server configuration. Requests share bounded caches and deadlines. Transient failure can serve an explicitly dated stale public record. Never substitute a cached owner, proposal or signing decision for a new check. Network, type, pool, position and wallet all scope queries. The app treats unavailable providers, empty wallets and partial pages as distinct results.

## Integration order

Start with common infrastructure, prove direct CLMM reads, then vault and second-venue identity. Add yield and simulation before rules, signing and credit. Keep new signing eligibility independent of the existing transfer-only rulebook. The published Testnet vault is unrelated to managed LP shares. See [plan](IMPLEMENTATION_PLAN.md).
