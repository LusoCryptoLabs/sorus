# Checks

On the scripts as built before 2026-12-31, 2026-12-22 to 24. The source has not changed since; the final form is now
built smaller, and what was run again on its bytes is in the next section.

- 108 tests in the CKB-VM, each refusal with its exact code, with both scripts and with each alone, and 20
  of the guard's own. The upgradable form passes the same suites.
- Every rule turned off, one at a time, with the other script absent: 159 in the type and 165 in the
  guard. A test notices 319; the other 5 change nothing, because another rule refuses the same thing, and
  `scripts/mutants.py` says which.
- A model written from `SPEC.md` alone, without the scripts' source: 479,000 transactions, honest and
  spoiled, and no difference from either script.
- 451,000 transactions in 2,000 long histories over three shards against a ledger kept apart. Sixteen
  scripts broken on purpose were all noticed. This run was on an earlier commit; since then the scripts
  changed one line of the text of a sale and nothing else.
- A generator of attacks that changes an honest transaction: 10,003 attacks on the final form and 10,008 on the upgradable one, no finding. Ten
  rules broken on purpose were all found.
- Both proof readers against the library, 231 million inputs under libFuzzer, no difference but the rule
  on siblings of section 15.
- Eight reviews, each from another angle. What they found is fixed, with a test, or written in section 10.
- On a local node: every action and its refusals (`devnet/shard/cycle.mjs`), and a thousand people without
  CKB at once, on 8, 2 and 1 shards, with the block limits of mainnet (2026-12-27): 959 good transfers done in 4, 11 and
  47 blocks, and 41 bad ones refused each time (`devnet/shard/crowd.mjs`).

Most cycles seen in one transaction: 1.6 billion, for 32 issues of 32 committed badges. A node puts one
above 70 million in a slower queue (section 11).

The package, on a local node, 2026-12-24 (`local.test.mjs`, `crowd.test.mjs` and `guide.test.mjs` in
`devnet/sdk`, `devnet/examples/event.test.mjs`):

- 26 tests of its calls, each with something it must refuse. Five people with a wallet each send at the same moment and
  all go through; a connection that falls after the node took the transaction does not issue twice.
- A collection over three shards and the gatherer: 50 passkeys get a badge each and then all give it away, next to texts
  that are not good, while the same wallet spends what the gatherer had set apart. A second gatherer that starts from nothing
  gives nobody a second badge. Making the collection is stopped after the first shard and goes on.
- Every block of the guide, as written, the page's in a browser with a virtual passkey.
- The event example: eight browsers claim at once, the server is stopped in the middle and started again, and each has one
  badge. Without `once` in it the same test gives badges twice, and fails.
- The first read of the testnet shard, 71 transactions: 2.6 to 4.2 seconds.

These checks were made by one team.

## The small build of the final form

Since 2026-12-31 `bin/final` is built for size, with no change in the source: 113,872 bytes instead of 162,144, so about
48,300 CKB less locked. A panic now stops the VM at once instead of leaving with a code. Run on these bytes:

- the 108 tests of both scripts, with each alone too, and the 20 of the guard;
- the generator of attacks: 10,010 attacks, no finding, and the ten rules broken on purpose, built the same way, all found;
- the same transactions given to both builds, those of the tests, of a random model and spoiled ones, about 190,000 runs
  of a script: none accepted by one and refused by the other. A build weakened on purpose was noticed. This was a review
  that started without the earlier results;
- the package's 26 tests, the gatherer's 5 and the event example on a local node;
- the package's 26 tests on testnet, on cells of their own (`0x7aadf68587ce7fd23adff690770dffdd561672d5382da55da0cba10f19cad43b`).
  One waits a fixed 15 seconds for a block, and passed there only when it waited for the block itself;
- every rule turned off, one at a time, each script built the same way: 159 in the type and 165 in the guard, with the same
  result as above, 319 noticed by a test and 5 refused by another rule;
- the model written from `SPEC.md` alone: 371,539 transactions, no difference from either script;
- the long histories: 2,000 of them, about 452,000 transactions, no difference from the ledger. Sixteen scripts broken on
  purpose, built the same way, were all noticed;
- on 2027-01-01, on testnet, a passkey on a phone (JoyID) gave a badge by signing the text, in
  `0x1650abaa9d3097501641a56be37e23ad1018a67e5c542debd7d8f4aa41a7ad1e`. The same signature with another receiver was refused (43).

## Testnet

The upgradable form is on testnet since 2026-12-22, with its cells in `devnet/shard/testnet-v3.json`:
59526 and 54598 CKB for the two code cells, once for everybody, and 172 CKB for each shard. Until
2027-01-01 they held larger builds of the same source (84918 and 77478 CKB), replaced in place in
`0x1398d749898d0b679ad099d8a1c4cd7bd963be906414fbe2e974cdcd6c1976a6`.

- `trial.mjs` and `trial-more.mjs` made 28 transactions that cover every action, and had a node run
  24 more that must be refused, each stopped with its own code.
- A gatherer sent the transfers signed by 60 people without CKB in two transactions, and refused 4 forged ones.
- On 2026-12-24 a passkey on a phone (JoyID, Chrome on Android) gave a badge by signing the text, in
  `0xc3e54f8b9896132d04d4a9f79fb3611dbf8f18f36603d955175243c0da72fc27`. A bot sent it and paid the fee;
  the owner put in no cell.

Testnet data can be replaced at any time.
