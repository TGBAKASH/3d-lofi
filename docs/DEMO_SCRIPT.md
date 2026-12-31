# LOFI CITADEL walkthrough without a wallet

Start the [local preview](CORE_MODEL_IMPLEMENTATION.md#run-the-integrated-application). These steps use labeled examples, deterministic checks and an optional preflight refusal in the local journal. No keys, purchased services, live submission, trades or publication are required.

1. Open the [3D Gate](http://127.0.0.1:5175/#citadel/gate). In sample history, the original 0.75 SUI request has 0.55 SUI available. Select the first opening. The dial shows 1.35 SUI at two hours.
2. Visit the Tribunal and select **Changed recipient**. Inspect SENTINEL, then move between the other four guardians and compare what each assessed. Open the related checks in the panel.
3. Open [Inspect bytes](http://127.0.0.1:5175/#verify/bytes). Load the matching example and then try a changed recipient. Compare the transferred result, gas source and two destinations. Select the flagged records or switch to the list.
4. Open [Verified transfers](http://127.0.0.1:5175/#verify). In a fresh local preview, use an illustrative public sender such as `0x1212121212121212121212121212121212121212121212121212121212121212`, a new reference, and `Send 10 SUI to Bob`. Select **Create draft**, review the terms, then **Inspect and simulate**. The initial 1 SUI single-payment limit stops this case before Testnet. The failed review is saved locally.
5. Inspect the rule findings, spending figures, five reports and failure reason. Observe which evidence is unavailable because construction and simulation never ran. No approval or signing control should be offered.
6. Open the guardians from this selected review. Check the stages in Execution, the service allowance in Treasury and the timeline in Archive. Use the equivalent text controls with motion paused.
7. In [Audit](http://127.0.0.1:5175/#verify/audit), find the reference. Download the private JSON and retain its fingerprint separately. Use **Private review file** under Inspect bytes to compare it. An early policy refusal has no transaction digest to reconstruct.
8. Open the [practice queue](http://127.0.0.1:5175/#control) and use the [maker, Risk and Treasury exercise](APPROVAL_QUEUE.md#try-a-review-locally). No practice identity or vote can open a verified wallet action.
9. Open the [Sale Desk](http://127.0.0.1:5175/#risk). Pin the illustrative book and test the minimum assumed outside allocation. Explore a provider exit, partial fill and staged plan. Remove unverified assumptions and inspect the result. The [risk guide](SALE_DESK_RISK.md) explains the arithmetic.

For the successful simulated review and wallet boundary, see the [recorded browser and read-only Testnet evidence](ADVERSARIAL_TEST_RESULTS.md). A test fixture can reproduce the controls without signing or broadcasting a transaction.
