# LOFI CITADEL · Product direction

Decision, 25 December 2026. Build a **transfer rehearsal workspace** for people supervising agent requests on Sui. *Can I pay this recipient now, what would it leave for the next request, and what still needs my attention?*

Extension, 27 December 2026. Give treasury operators a separate **Execution desk** to test a proposed SUI sale. *If liquidity vanishes, can the sale still meet the required USDC proceeds, and what would have to change?* The two workflows share a method. Establish the limit, vary one assumption, find a boundary and preserve the inputs behind the decision.

## What the existing product tells us

The strongest moment in the initial build came two hours into the sample timeline. A 0.75 SUI request exceeds the 0.55 SUI remaining allowance. An earlier 0.8 SUI spend ages out, leaving 1.35 SUI. The draft then fits, but still needs explicit review. The user can see this before connecting a wallet. The initial build lost the draft on exit. Operations and the Citadel now share its selection, history source and forecast. Tribunal shows how a current review of one payment differs from its estimate.

## Choices considered

These are product hypotheses derived from working through the app. There are no invented customer interviews or market estimates. The criteria are repeat use, value without a connected wallet, fit with existing evidence and rules, a real reason for a spatial view, and a credible path to a finished local workflow.

| Direction | User job and return trigger | Advantage | Deciding constraint |
| --- | --- | --- | --- |
| **Transfer rehearsal** | Check a series of outgoing requests against changing limits whenever a payment arrives | Combines time, priority, policy and review in one inspectable calculation. Useful offline. | Must distinguish a forecast from permission and a network simulation. |
| **Institutional sale rehearsal** | Check proceeds before a treasury sale, then repeat after a bid withdrawal, a new quote or a new book | Quantifies the minimum buyer allocation, exact failure boundary and headroom. Cases can be replayed privately. | Displayed depth is partial and changes quickly. Separate the evidence from any order or wallet action. |
| Vault operations desk | Watch the owner, grants, balance and limit usage of a shared vault | Strong for repeat operators with assets in custody | Depends on a particular contract and sufficient indexed history. Direct transfers have different protections. |
| Incident reconstruction | Revisit an unexpected transfer and compare what was proposed with what was recorded | Archive and district navigation make an effective case viewer | Value appears after a problem, and incomplete wallet history could give false confidence. |
| Agent onboarding studio | Set permissions for a new agent and preview their effects | Reuses per-agent grants and the five guardians | Occasional use. A local grant is easily confused with a Move permission. |
| Interactive safety course | Learn to recognize why a request is refused using the existing local examples | Memorable, easy to demonstrate without funds | Little incentive to return after finishing the examples. |
| Developer policy console | Feed structured proposals into a local API and inspect an evaluation report | The shared TypeScript engine is already portable | Requires specialist knowledge and gives the 3D world very little to do. |

## Chosen experience

1. **Rehearse before connecting.** Start with an explicit sample or use activity recorded in this browser. Edit a recipient, amount and proposing guardian. Show where each number came from. Never label the remaining policy allowance as a balance.
2. **See the next consequence.** Move through the next 24 hours. Explain which spend expires, what fits, what needs approval and what waiting cannot fix. Let a user compare the effect of more than one planned request without writing hypothetical spend to the real history.
3. **Follow the same request.** In the Citadel the user can follow the relevant checks through the districts, inspect a reason and navigate directly to the matching control. The same information and actions must be available in the workspace without WebGL, motion or a mouse.
4. **Review the exact intent.** Separate the local rule result from a Testnet dry run. Carry the original agent, asset, recipient and amount across views. Invalidate outdated decisions. Only a fresh eligible single SUI transfer may proceed to explicit wallet review. A rehearsal never signs, reserves, schedules or broadcasts.
5. **Leave a useful record.** Preserve enough context to explain a decision later. Mark samples, estimates, unavailable reads and chain confirmations distinctly. Provide a local export and explicit disclosure for optional sharing.

## Why the sale desk belongs here

An institutional treasury can have a cash obligation even when the SUI sale size is fixed. A single quoted price hides the quantity available at each price. A total proceeds figure hides whether the threshold moved. These are two independent risks and the desk tests them separately.

| Decision | Reproducible observation with illustrative bids | Product response |
| --- | --- | --- |
| Can a smaller private allocation work? | At 1.982 USDC per SUI the 31,000 SUI split misses by 37.47 USDC. At 32,000 it clears by 16.46. | Display the first pass and the neighboring failure in the chosen step size. |
| Should the buyer take more? | At 1.95 only 78,000 through 81,000 SUI passes. | Show the entire feasible interval and let the user inspect either side. |
| Would one cancellation change the result? | Removing bids at a price used by the split can force lower fills or leave the ticket incomplete. | Inspect exact prices inside grouped columns, show the last pass and first failure, and test every single-price loss independently. |
| Did the economics improve? | With the best bid removed and no buyer, raising loss tolerance from 100 to 120 bp cuts the floor by 2,000 USDC. Net proceeds remain 988,290.70. | Pin the old case, compare net and floor separately, and flag a pass that relies on lowering the floor. |

The [source review](MARKET_SOURCES.md) records how much of the market each read covers. A comparison of changed books also reprices the pinned ticket under unchanged assumptions. Estimates for different sale sizes and incomplete fills have no comparative proceeds delta. The pinned case is private to the tab. Reports describe one chosen case at a time.

## Why this can stand on its own

A point-in-time confirmation cannot answer which subsequent request loses capacity. A transaction history cannot explain a draft that never reached the chain. Combining a reproducible policy engine, an exact expiry timeline and reviewable evidence answers both. The visual test is whether choosing a point in the Citadel helps someone find the relevant check faster. Every visual effect must support that task or stay out of its way.

## Boundaries and checks for success

- The five guardians explain deterministic results. No generated text authorizes a transaction.
- Local browser activity is incomplete by design. Testnet vault state, direct wallet transfers and illustrative history have separate meanings. The deployed Move package and the local source can differ.
- Public Mainnet prices are read-only. The sale desk never signs, submits orders or writes spending. Direct wallet actions and vault observations remain Testnet workflows.
- A first-time user can reproduce the sample opening, explain the approval threshold, compare a second request, find a blocked recipient, and save or revisit the outcome without funds.
- On a narrow screen and with reduced motion the same path remains available. Failure of an optional service, an asset or WebGL must leave the review path usable.
