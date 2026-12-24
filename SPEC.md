# Shard specification, version 3

Objects (badges, collection pieces, tickets, certificates) that have no cell of their own. One
cell, the shard, holds a sparse Merkle tree with every event and badge created in it.
Receiving, holding and moving an object costs only a transaction fee, and a toll when the shard is
very busy (section 9). A sale pays the seller a cell besides.

This document is the rule. Two scripts enforce it independently, and a transaction that updates a
shard is valid only when both accept it:

- the **type** script of the shard cell;
- the **guard**, the lock script of the shard cell.

A shard is of one version for life, and a change of any rule is a new version. Versions 1 and 2 were
test versions, on testnet only. Section 13 says what each one lacked.

All numbers are little endian. `H(a | b | ...)` is blake2b-256 with personalization
`ckb-default-hash` over the concatenation. A lock hash or type hash is the CKB script hash.
"Refused (N)" gives the exit code; both scripts use the same one, except where section 14 says so.

## 1. The cell

- type: `{ code_hash: type code, hash_type: data2, args: type_id(32) | guard_code_hash(32) }`.
  `type_id` follows the CKB type id rule (blake2b of the first input and the output index at
  creation).
- lock: `{ code_hash: guard_code_hash, hash_type: data2, args: empty }`.
- data, 34 bytes: `version(1) = 3 | root(32) | heat(1)`.

In the testnet form (the `upgradable` build) both scripts are named by type id instead: `hash_type:
type` in the type and in the lock, `code_hash` being the type hash of each code cell, and
`guard_code_hash` in the args being that of the guard. Nothing else differs. A build accepts only
its own form.

A shard is created with `root` all zero and `heat` 0. It is never destroyed. Its capacity never goes
down. Its lock and type never change. A transaction updates at most one shard under this guard; it may
create new ones besides.

A cell whose lock has the guard's code but is not data2 with empty args is not a shard and can never
be spent. A reader recognizes a shard by its type script's code hash and by the guard named in its
args, never by the lock alone.

## 2. The tree

A sparse Merkle tree as in `nervosnetwork/sparse-merkle-tree` (commit e755dd1, version 0.6.2), with
the hasher above. A key that is absent has the value zero (32 zero bytes).

| Entry | Key | Value |
|---|---|---|
| event | `H(0x01 | event_id)` | `H(event fields)` |
| exported event | same | `H("X" | dest | event fields)` |
| badge | `H(0x02 | event_id | number u32)` | `H(owner | content | seq u32 | rules | listing)` |
| burned badge | same | 32 bytes of 0xff |
| revoked badge | same | 32 bytes of 0xfe |
| exported badge | same | `H("x" | dest | owner | content | rules)` |

No action writes zero over a value: once an entry exists its key is never empty again.

- `listing`, 32 bytes, is zero when the badge is not for sale, else `H(sale)`. The seller is the
  owner.
- **event fields**, 219 bytes: `organizer(32) | issuer(32) | from(32) | max u32 | issued u32 |
  meta(32) | terms(83)`. `issuer` is zero, or a second owner that may issue and nothing else.
- `event_id` is `H("e" | creator | salt(32))` for an event created here, `creator` being its first
  organizer, and `H("i" | from | old_event_id)` for an imported one, so nobody can take the id of
  another. The same creator and salt give the same id in every shard: an event is named by its shard and
  its id together.
- `from` is zero for an event created here, else the type hash of the shard it came from.
- `meta` is `H(event data)`. Badge numbers of an event run from 1 to `max`. `seq` starts at 0.
- `terms`, 83 bytes: `flags u8 | royalty u16 | price u128 | currency(32) | dna_root(32)`.
  - flags: 1 open, 2 bound, 4 revocable, 8 recoverable, 16 mutable; other bits are 0.
  - `royalty` is in parts of 10000, at most 5000; when bound it is 0.
  - Not open: `price` is 0. `price` 0: `currency` is zero. `price` is below 2^96.
  - Mutable: `dna_root` is zero.
  - Anything else is refused (32).
- `rules`, 3 bytes: `flags u8 | royalty u16`: the terms' flags without the open bit, and their
  royalty. They are copied into the badge when it is made and never change. In an action, `flags`
  with the open bit or above 30, `royalty` above 5000, or a bound badge with a royalty, is refused
  (32).
- `sale`, 144 bytes: `pay_to(32) | only(32) | currency(32) | start u128 | end u128 | t0 u64 | t1 u64`.
  `pay_to` is not zero; `1 <= end <= start < 2^96`. A fixed price has `start = end` and `t0 = t1 =
  0`. A falling price has `end < start`, `t0 < t1` and `t1 - t0 < 2^32`; the times are Unix seconds.
  Anything else is refused (46). `only` zero means the badge may go to anyone.
- `currency` is zero for CKB, else the type hash of a token whose cells hold `amount u128` as their
  first 16 bytes of data (sUDT, xUDT).
- An owner is 32 bytes: a lock hash, or a key owner `H("k" | alg u8 | key_hash(20))`, see section 7.
  An organizer, an issuer and a `pay_to` have to be lock hashes: the scripts cannot tell, but a key
  owner never issues, and no output pays one.

## 3. A transaction

Inputs: the shard cell, and at least one other cell. Every input that is not the shard has the same
lock; its lock hash is the **actor**. That lock's code hash is not the guard's, whatever its args or
hash type. The actor's inputs may carry a type and data.

The witness at the index of the shard input is a `WitnessArgs`, at most 500000 bytes (otherwise
refused (15)), whose `output_type` field holds:

```
n u16 | action 1 | ... | action n | proof
```

`1 <= n <= 32`. Its `lock` and `input_type` fields are ignored, and a fourth field is refused (15). The actions run in order on the same
tree. Each action names the entries it touches, with the value each has before and after. When two
actions touch the same key, the later one starts from the value the earlier one left (otherwise
refused (38)). `proof` is one compiled proof (`CompiledMerkleProof`) for all the keys touched: with
each key's value before the first action it must give the input's `root`, and with each key's value
after the last action it must give the output's `root`. An entry that is only read is touched with
the same value before and after. Nothing follows the proof.

A sibling given as `count(1) | base node(32) | zero bits(32)` (opcode 0x51, section 15) at height `h` must be one that a tree
has there: `1 <= count <= h`, and no zero bit set outside heights `h - count` to `h - 1`. Otherwise the
transaction is refused. The same holds for the proofs of section 8, where the code is 49.

A **payment** of `amount` in `currency` to `to`, at output `index`, is an output with lock hash `to`
and:

- `currency` zero: no type, no data, capacity at least `amount`;
- otherwise: type hash `currency`, exactly 16 bytes of data, and that u128 at least `amount`.

Payment indexes strictly increase through the transaction, in the order the payments are read, so
one output pays once. Anything else is refused (27). Another script in the same transaction may count
the same output for itself: a seller who also sells elsewhere uses another `pay_to`, and an organizer
is a lock that no other protocol pays.

## 4. Parts of an action

**head**, 75 bytes: `event_id | number u32 | content | seq u32 | rules(3)`. It names a badge whose
value is `badge(owner, content, seq, rules, listing)`. The action gives `owner` and `listing` besides:
in the fields below, `old_listing` is the listing the badge has now, zero or not. Where a new badge
value is written without a listing, its listing is zero.

**event read**: `event fields | gone(32)`. The action reads the event's entry and leaves it as it is:
its value before and after is `event(event fields)` when `gone` is zero, else `exported event(gone,
event fields)`. So what an organizer does with the event later, exporting it included, does not stop
its badges here from being sold or from arriving. Where an event read stands for a badge, `rules` of
the badge must equal `rules(terms)` of the event (otherwise refused (32)).

**auth**, always the last field of the badge's side, says who the owner is:

- `0xff`: the actor;
- `alg u8 (0 or 1) | until u64 | key_hash(20) | signature fields`: the key owner `H("k" | alg |
  key_hash)`, who signed the text of section 7. When `until` is not 0, the shard input must have been
  committed in a block whose timestamp, in whole seconds, is below `until`; otherwise refused (44).
  The header of that block is among the header deps; if it cannot be read, refused (48);
- any other byte: refused (35).

An action that writes `seq + 1` is refused when it would overflow. Burn, export and revoke do not
write it, so a badge at the last `seq` can still end.

Terms and rules are checked wherever they appear. The **owner** of a **bound** badge can only burn
it, export it, or unlist it (an empty act that raises `seq`); transfer, list, fill and swap
on it are refused (45).

"The actor is the organizer" and the like: otherwise refused (58).

## 5. Actions

Each action is one byte and its fields. Any other action byte, or an action cut short, is refused.

**1 create event.** `salt(32) | issuer | max u32 | terms | len u32 | data`. `max >= 1` (23), `1 <=
len <= 65536` (31). Event `H("e" | actor | salt)`: zero -> `event(actor, issuer, 0, max, 0, H(data),
terms)`.

**2 issue.** `event_id | event fields | n u16 | n times (recipient | content | plen u8 | plen
hashes)`. The actor is the organizer, or the issuer when that is not zero. `1 <= n <= 32` (25),
`issued + n <= max` (24), recipients not zero (26). Event -> the same with `issued + n`. For k = 1..n,
badge `issued + k`: zero -> `badge(recipient_k, content_k, 0, rules(terms))`. Contents follow section
6; with no commitment the actor chooses them.

**3 transfer.** `head | old_listing | new_owner | auth`. Not bound; `new_owner` not zero (26). Badge
-> `badge(new_owner, content, seq + 1, rules)`.

**4 list.** `head | old_listing | sale | auth`. Not bound. Badge -> the same owner, `seq + 1`,
listing `H(sale)`.

**5 unlist.** `head | old_listing | auth`. Badge -> the same owner, `seq + 1`, no
listing. `old_listing` may be zero: this cancels every text signed for this `seq`.

**6 fill.** `head | seller | sale | to | header u32 | pay_index u32`, then, when `rules.royalty > 0`,
`event read | royalty_index u32`. Not bound; `seller` and `to` not zero (26); `only` is zero or `to`
(otherwise refused (47)). The actor pays and the badge goes to `to`, who may be a key owner with no
CKB. The price `p`:

- fixed: `start`, and `header` is ignored;
- falling: let `t` be the timestamp in whole seconds of the block at header dep `header` (refused
  (48) if there is none). `t <= t0`: `start`. `t >= t1`: `end`. Otherwise
  `start - floor((start - end) * (t - t0) / (t1 - t0))`.

With no royalty, a payment of `p` in `sale.currency` to `pay_to`. With one, `r = floor(p * royalty /
10000)`: a payment of `p - r` to `pay_to` at `pay_index`, then, when `r > 0`, one of `r` to
`organizer` at `royalty_index`; when `r` is 0, `royalty_index` is ignored. Badge:
`badge(seller, content, seq, rules, H(sale))` -> `badge(to, content, seq + 1, rules)`.

**7 burn.** `head | old_listing | auth`. Badge -> burned.

**8 mint.** `event_id | event fields | to | content | plen u8 | plen hashes | pay_index u32`. Open
(33); `issued + 1 <= max` (24); `to` not zero (26); with a price, a payment of `terms.price` in
`terms.currency` to `organizer`, otherwise `pay_index` is ignored and takes no part in the increasing
order. Contents follow section 6, and with no commitment the content is zero (34). Event -> `issued +
1`; badge `issued + 1`: zero -> `badge(to, content, 0, rules(terms))`. Anyone may be the actor, and
`to` may be a key owner with no CKB.

**9 swap.** `head A | old_listing A | head B | old_listing B | auth A | auth B`. Neither is bound and
they are two different badges (otherwise refused (16)). Badge A goes to B's owner and badge B to A's,
each with `seq + 1`, its own content and rules, and no listing.

**10 export.** `head | old_listing | dest | auth`. `dest` is not zero and not this
shard (42). Badge -> `exported badge(dest, owner, content, rules)`.

**11 export event.** `event_id | event fields | dest`. The actor is the organizer; `dest`
is not zero and not this shard (42). Event -> `exported event(dest, event fields)`.

**12 import event.** `old_event_id | source | dep u32 | event fields | proof_len u32 | proof`. The
event fields are those of its entry in the source as the cell dep has it. The actor is the organizer;
`max >= 1` (23) and `issued <= max` (24). Section 8 with the source's key `H(0x01 | old_event_id)` and
value `exported event(this shard, event fields)`. Event `H("i" | source | old_event_id)`: zero -> the
same fields with `from = source`.

**13 import badge.** `old_event_id | event read | number u32 | owner | content | plen u8 | plen
hashes | dep u32 | proof_len u32 | proof`. Anyone may send it. `from` is not zero (otherwise refused
(49)), `1 <= number <= issued` (otherwise refused (24)) and `owner` is not zero (26). The content
follows section 6 for that number, any content when there is no commitment. Let `id` be `H("i" |
from | old_event_id)`; the event read is of `id`. Section 8 with the source `from`, key `H(0x02 |
old_event_id | number)` and value `exported badge(this shard, owner, content, rules(terms))`. Badge
`(id, number)`: zero -> `badge(owner, content, 0, rules(terms))`.

**14 hand over.** `event_id | event read | new_organizer | new_issuer | index u32`. The actor is the
organizer; `new_organizer` not zero (26). At least one of the two changes (otherwise refused (16)).
When the organizer changes, a payment of 0 CKB to `new_organizer` at `index`: an output that shows
the lock exists and can be paid. When only the issuer changes, `index` is ignored and takes no part
in the increasing order. Event -> the same with `new_organizer` and `new_issuer`, still exported to
`gone` when `gone` is not zero. A key owner cannot become the organizer, because no output has it as a
lock hash. From here on the new
organizer has every power of the old one, and receives the price of a mint and the royalty.

**15 revoke.** `head | owner | old_listing | event read`. The actor is the organizer, `owner` not
zero (26), and the badge is revocable (otherwise refused (59)). Badge -> revoked.

**16 amend.** `head | owner | old_listing | new_owner | new_content | event read`. The actor is the
organizer; `owner` and `new_owner` not zero (26). If `new_owner` is not `owner`, the badge is
recoverable; if `new_content` is not `content`, it is mutable (otherwise refused (59)). At least one of
the two changes (otherwise refused (16)). Badge -> `badge(new_owner, new_content, seq + 1, rules)`.
A bound badge can be amended.

## 6. Committed contents

`dna_root` zero: no commitment, and `plen` must be 0. Otherwise the content of number N is proven by
exactly `d` hashes, `d` being the smallest number with `2^d >= max`: start from `H(0x00 | N u32 |
content)`; for each hash, bottom up, if the current position is even the node is `H(0x01 | current |
hash)`, else `H(0x01 | hash | current)`, and the position halves. The position starts at `N - 1`.
The result must equal `dna_root`. Anything else is refused (34).

A root gives at most one content per number, because each number has one place, the leaf holds the
number, and leaves and nodes hash with different prefixes. Places with no content hold any 32 bytes,
zero by convention. An organizer who commits a tree in which some number cannot be proven
stops the event at that number: numbers are issued in order.

## 7. Signed actions

The owner is `H("k" | alg | key_hash)`, so the same key hash under two algorithms is two owners. A
signature is checked by spawning a `ckb-auth` binary found among the cell deps by data hash (hash
type data1; refused (36) if it is not there) with four arguments as lowercase hex strings: algorithm
(1 byte), signature, a 32 byte digest, key hash. Exit code 0 means valid, anything else is refused
(37).

**alg 0, CKB secp256k1.** `key_hash` is the first 20 bytes of `H(compressed public key)`. The
signature fields are `signature(65)`. The digest is `H("Nervos Message:" | text)`. The binary is
`auth`, data hash `0x24cbc0576afd0bb1e73871363d4724d5a09f428c16090a0f2cb71de6a4221372`, called with
algorithm 0.

**alg 1, passkey (WebAuthn, P-256).** `key_hash` is the first 20 bytes of `H(public key)`, the public
key being the 64 bytes `x | y`. The signature fields are `ad_len u16 | authenticator data | cd_len u16
| client data JSON | public key(64) | signature(64)`, the signature being `r | s`. Rules:

- the authenticator data is at least 37 bytes and bit 0 of its byte 32 (user present) is set;
- the client data starts with `{"type":"webauthn.get","challenge":"` followed by the base64url
  encoding, without padding, of the text, followed by `"`; the three are refused with (43);
- the digest is `sha256(authenticator data | sha256(client data JSON))`;
- the binary is `auth_libecc`, data hash
  `0x6f3863542799acc1aa858f51ceaa9019e916adc4920f6658d01fce29ce854454`, called with algorithm 17 (hex
  `11`) and, as its signature argument, `public key(64) | signature(64)`. It checks the P-256
  signature over the digest and that the key hash belongs to the public key.

The text is these lines joined by a line feed (0x0a), none at the end:

```
CKB badge shard
action: <transfer|list|unlist|burn|swap|export>
number: <decimal>
seq: <decimal>
<action lines>
send before: <decimal Unix seconds, or "no limit" when until is 0>
event: <event_id>
shard: <type hash of the shard cell>
```

- transfer: `to: <new_owner>`; export: `to: <dest>`; burn, unlist: none.
- list: `price: <start>`; for a falling price then `falls to: <end>`, `from time: <t0>`, `to time:
  <t1>`; `currency: shannon (100000000 is 1 CKB)` or `currency: <type hash>`; `pay to:
  <pay_to>`; when `only` is not zero `only to: <only>`; when `rules.royalty` is not zero `royalty:
  <royalty> of 10000`.
- swap: `for number: <number>`, `for seq: <seq>`, `for event: <event_id>` of the other badge.

Numbers are decimal and prices are in the smallest unit, also those of a token, whose decimals the text
does not know; a 32 byte value is 32 lowercase hex characters, a space, and 32 more.

## 8. Reading another shard

The cell dep at index `dep` has the type hash `source`, which is not this shard's. It is a shard of the
same rules: its type script has the code hash and hash type of this shard's type, 64 bytes of args, and
the same guard in the last 32. Its data is that of section 1, 34 bytes, version 3. `proof` is a compiled
proof of one key, and with the value given it must lead to that `root`. Anything else is refused (49).

The value of an exported badge never changes again, and that of an exported event only by a hand over
there, so any later state of the source proves it, each with a proof made for its own root: an update
of the source while an import is on its way asks for a new one. As the source is a shard, what arrives was issued
there under these rules, and an organizer cannot bring in what was never issued.

Exporting is final. A badge sent to a `dest` its event never reaches is lost, and a `dest` that is
no shard cannot be told apart by the scripts, so an app exports a badge only to where the event
already is. `issued` of an imported event is what the source said: it bounds the numbers that can
arrive, and does not say that so many badges exist. An event that left keeps its organizer here, who
can still revoke or amend the badges that stayed and receives their royalties. Handing the event
over in the new shard does not change that: whoever hands over an event that has moved does it in
both shards, and whoever receives one checks both.

## 9. Heat

Let `rested` be the low 56 bits of the shard input's `since`, capped at 255, when its top byte is
exactly 0x80 (relative, block number); otherwise 0. Then

```
heat' = min(255, max(0, heat - 2 * rested) + 1)
```

The output's `heat` must be `heat'` (39). When `heat' > 16`, let `steps = heat' - 16`: `steps` must be
at most 40 (40) and the output's capacity must be at least the input's plus `100000 << steps`
shannons (41). The toll stays in the cell for good, like the rest of its capacity.

## 10. What the rules do not give

**Powers of an organizer.** Revocable, recoverable and mutable are chosen when the event is made, are
written in every badge, and cannot be added or removed later. They end where the badge ends: whoever gets
hold of the owner's key can burn a recoverable badge or export it, and then nobody recovers it. Whoever
takes a badge with one of them depends on its organizer for as long as the badge lives: the organizer of
a recoverable badge can sell it and take it back. An app shows these flags before a badge is accepted,
bought or swapped. A badge without them can only be moved or ended by its owner. An organizer can also
end an open mint at any time, by exporting the event, and an open mint has no limit for each person: the
first to come can take all that is left, 32 in a transaction.

**A lost organizer key.** Handing over needs the organizer. An organizer that matters is a lock that
survives the loss of one key, such as a multisig, with a separate issuer for daily use. An issuer key
that leaks can issue up to `max` until the organizer replaces it. The payment in a hand over shows
that the new lock exists, not that someone holds its key or agreed to it: anyone can be made the
organizer or the issuer of an event, as anyone can be given a badge. A reader shows who created an
event and every hand over, not only who has it now.

**Time.** A script on CKB can prove that a moment has passed, never that it has not. `until` is
compared with the block of the shard's last update, so a text stops being valid at the first update
of the shard after `until`, by anyone; in a shard nobody uses, it can still be used late. The owner
ends every text signed for the badge's `seq` with any action on it that the chain accepts. A key owner
needs someone to send that action, and a text signed ahead for a later `seq` starts to be valid when the
badge gets there, so an app asks only for the `seq` the badge has. The shard's last update must be in a block, so an
action with a time limit cannot follow another update in the same block. For the same reason a price
can fall with time but not rise, and a buyer may use any block's header: an older one gives a higher
price.

**Royalties.** One is owed on a sale made with `fill`, in the currency of the sale. A transfer or a swap
owes none, and a seller can name as currency a script of their own that has the real price paid beside
it. So a royalty holds between people who sell the usual way, and whoever wants to avoid it can. In CKB the organizer's output needs its own minimum
capacity, whatever the royalty is, and the buyer adds the difference. It is about 61 CKB for a usual
lock and grows with the lock's args, so an organizer with a very large lock, from the start or by a hand
over, makes sales that owe a royalty too expensive. Transfers and swaps go on. The same minimum holds
for any payment in CKB.

**Who the actor is.** Whoever can open the lock. An owner under a lock that others can open, such as
anyone-can-pay, can lose the badge to them. So can an owner whose lock signs only part of a transaction,
as open orders do: whoever completes it can add the shard and act as that owner. The same lock as
`pay_to` or as organizer can be paid with its own cell, taken in and given back whole. An app refuses
these locks in all three places. The guard's own lock opens for anyone who updates a shard, so a token
issued by it could be made by all. An owner's fee is paid by cells of the same lock, as an actor is one
lock; only a key owner has it paid by another. A lock that opens only next to a cell of another lock can
never act here. What is given to the lock hash of the guard itself, a badge, an event or a payment, is
lost.

**What a swap text shows.** It names the other badge by event, number and `seq`, not by its content. Once
that badge exists, any change of it raises `seq` and ends the text. An app does not ask for a
signature against a badge that has not been issued yet.

**What a passkey proves.** The key signed the text with the user present. The scripts do not check the
site, the origin or the user-verified bit of the client.

**A listing has no end.** `send before` limits when a signed text can be used. Once the badge is
listed, the sale stands until the owner unlists it or the badge moves.

**Whoever carries a signed list chooses the moment.** They can hold it until a falling price is at its
floor, then list and buy in one transaction, and nobody else sees the sale. So `end` is the price a
seller accepts from the carrier. In the same way a second list text at a higher price does not cancel
the first, which can still be used until the badge's `seq` changes: an app that changes a price first
takes the badge to a new `seq`, or lists it itself.

**The witness is not signed.** The usual CKB lock signs the inputs, the outputs, the deps and its own
witness, not the witness of the shard. The output's `root` and every payment are among the outputs, so
someone who relays a transaction can change the shard's witness only into one that ends in the same tree
with the same payments, or into one that is refused. A field that an action ignores can be changed on the
way, and the ignored fields of the `WitnessArgs` can be filled up to the limit of size: the transaction
has the same hash and a lower fee rate, and may wait. The same proof and the same signature can be
written in more than one way, a proof also longer, so the bytes of a witness identify nothing.

**One update at a time.** Anyone may update a shard, and an action is built on its current root. Two
people who do not know of each other cannot both use it in one block, and someone who pays for it can
delay others. Up to two updates in each block cost only their fees, when the first one proves with
`since` that the cell rested a block; from three on heat rises and the toll doubles with each step. So
it is cheap to take both turns of every block, a fraction of a CKB a day, and heat does not stop it: the
others outbid the fee, or use another shard. A burst also leaves the shard hot: 32 updates in one block
cost their sender 131 CKB, and the next person waits 9 quiet blocks or pays part of the toll. None of it
lets anyone move another's badge.

**The code cells.** A shard needs four cells as deps: its two scripts and the two `ckb-auth` binaries. If
the cell of a binary is spent, whoever wants puts the same bytes in another cell and all goes on, as they
are found by data hash; until then nobody uses the shard, or a key owner cannot sign. The signature
binaries take about 151,000 and 104,000 CKB while they are there. A deployment says who can spend each
of the four.

**Not checked.** That an event's data means anything, that a content points to something that exists,
or who paid the fee. A price in CKB above what a cell can hold is accepted, and nobody can pay it.

## 11. Conventions

**How much fits.** The scripts allow more bytes than a node relays: by default a transaction takes at
most 512,000. One above 70,000,000 cycles waits in a node's slower queue: ckb 0.205 with its default
settings took 32 passkey transfers in one transaction, 475 million, on 2026-12-24. A block takes 3.5
billion. Both scripts together, in a tree of a million entries, about, measured on 2026-12-22: a
transfer 2.5 million cycles, 32 transfers 63, 32 sales with a royalty 70 to 75, 32 swaps 124, an issue
of 32 badges 69, or 82 with committed contents. A signature adds about 3 million with a CKB key and 13
with a passkey. A node orders transactions by the larger of their bytes and their cycles times 0.00017,
so a builder pays the fee for that.

**Pictures.** A badge may stand for a file: its content is `H("badge file" | file)`, with `file = type
length u8 | type | bytes`. The transaction that issues the badge carries the file in witnesses placed
after those of its inputs, in pieces of `"badge file" | file number u16 | piece number u16 | pieces u16
| part`, each part at most 32000 bytes, because the usual CKB lock refuses a witness over 32 KB. A
reader joins the pieces and accepts the file whose hash is the content. The file stays in the chain's
history and in no cell, so it costs a fee and locks nothing; a reader needs a node that keeps old
transactions. Show only raster types (png, jpeg, webp, avif, gif).

**Lanes.** One cell takes few updates per block. A collection that needs more is created in several
shards, each with its own event: with `L` lanes, badge `n` of lane `i` (from 0) is number `(n - 1) * L
+ i + 1` of the collection. The lanes are made with one salt, so the collection has one `event_id` in all.
The event data of every lane is the same, and its field `lanes` lists the type args of all the shards in
the order of `i`, as hex strings; they share their code hash and hash type. A reader takes the list only
when every lane agrees, on the data, on the terms, and on the split of the numbers: of `M` numbers, lane
`i` has a `max` of `floor((M - 1 - i) / L) + 1`.

## 12. Reading a shard

The leaves are not stored on chain as such: they are in the witnesses of the transactions that
changed them. The event data is published by action 1 and bound by `meta`. A reader needs a CKB node
and nothing else:

1. Find the live shard cell by its type script. Walk back: the transaction that created a shard cell
   has the previous shard cell among its inputs (the input with the same type), until the transaction
   where no input has that type, which created the shard.
2. From the creation forward, for each transaction: the actor is the lock hash of any input that is
   not the shard; the actions are in the `output_type` of the witness at the shard input's index; `n`
   and the formats of section 5 tell where each action ends, and the proof is what follows.
3. Apply each action to a local tree and compare its root with the `root` in the shard output. They
   must match at every transaction; a reader that finds a mismatch has a bug, because the scripts
   accepted the transaction. What a transaction did to an entry is its value before it and after it:
   whoever relays one can add steps that undo each other, such as an issuer named and removed again.

The owner of a badge is the `owner` in its value after the last transaction. To show one badge without
replaying, a server may hand out a proof of its key against the current `root`, which anyone checks
against the live cell. The rule of section 3 on siblings is part of that check.

The proof shows what is in an answer, not what was left out of it. An app that lists somebody's badges asks
more than one server, or replays the shard itself (`devnet/reader`).

## 13. Versions

- Version 1: events with one organizer for life, transfer, list and fill in CKB, burn, open mint,
  export.
- Version 2: bound badges, a time limit in signed texts, sales in tokens, to one buyer and at a
  falling price, swaps, royalties, imports.
- Version 3: one entry per badge, with its listing inside; a separate issuer, handing an event over,
  revocable, recoverable and mutable badges, and minting or buying for someone else, who needs no
  CKB.

A shard of one version does not read a shard of another.

## 14. Error codes

| Code | Fault |
|---|---|
| 1 to 4 | a syscall failed, or a structure does not parse |
| 10 | script args or hash type not as section 1 |
| 11 | type id rule broken at creation, or two cells of one shard in the inputs or in the outputs |
| 12 | the same as the second fault of 11, checked again |
| 13 | a new shard does not start with a zero root and heat 0 |
| 14 | cell data is not 34 bytes of version 3 |
| 15 | no witness, no `output_type` in it, or a witness too long |
| 16 | an action is unknown, truncated or malformed, `seq` would overflow, a swap of a badge with itself, or an amend or a hand over that changes nothing |
| 17 | no input besides the shard, or the actor's lock runs the guard's code |
| 18 | the other inputs do not share one lock |
| 19 | the shard's lock changed, or a new shard is not under its guard |
| 20 | the shard's capacity went down |
| 21 | the values before do not give the input's root |
| 22 | the values after do not give the output's root |
| 23 | `max` is zero |
| 24 | the cap would be exceeded, an imported number is not among the ones issued, or an imported event has more issued than its `max` |
| 25 | the number of actions is not 1 to 32, or an issue's count is not 1 to 32 |
| 26 | an owner is zero |
| 27 | a payment is missing, short, or carries a type or data it should not; or its index does not increase |
| 28 | the shard would be destroyed |
| 30 | the proof does not parse, or has a sibling no tree has (type only; the guard gives 21) |
| 31 | event data empty or too long |
| 32 | terms or rules malformed, or not those of the event |
| 33 | mint on an event that is not open |
| 34 | content not proven by the commitment |
| 35 | unknown signature algorithm |
| 36 | the verifier binary is not among the cell deps |
| 37 | the signature is not valid for the text and the owner |
| 38 | an action starts from another value than the one an earlier action of the transaction left |
| 39 | the output's heat is not the one of section 9 |
| 40 | more than 40 steps above heat 16 |
| 41 | the toll is not in the output's capacity |
| 42 | an export destination is zero or this shard |
| 43 | passkey fields malformed: authenticator data, client data or challenge |
| 44 | the signed text's time has passed |
| 45 | the badge is bound |
| 46 | the sale is malformed |
| 47 | the listing is for another buyer |
| 48 | a header the action needs is not there |
| 49 | the other shard is not there, or does not hold that value |
| 58 | the actor is not the organizer, or for an issue neither the organizer nor the issuer |
| 59 | the badge's rules do not give the organizer this power |

When a transaction has several faults, which code comes out is not part of the rules. When both
scripts refuse, a node reports the guard's code, because a lock runs before a type. The guard differs
in these:

| Code | Fault |
|---|---|
| 15 | also an action cut short, where the type gives 16, or 31 in the data of an event and 34 in the hashes of a commitment |
| 50 | the cell under the guard has no type |
| 51 | more than one input under the guard |
| 52 | the type is not of section 1 with this guard's code hash in its args |
| 53 | the lock is not of section 1 |
| 54 | more than one output carries the shard's type |
| 55 | the actor's lock runs the guard's code |
| 56 | `seq` would overflow |
| 57 | another syscall failure |

## 15. The tree

The tree is that of `sparse-merkle-tree` 0.6.2 (nervosnetwork, commit e755dd1) with the hash `H`. What a
third implementation needs of it:

- A key is 32 bytes. Bit `i` is bit `i % 8`, lowest first, of byte `i / 8`. Height 0 is the leaf and the
  root is at height 256. The two children of a node at height `h + 1` differ in bit `h` of the key: 0 is
  left, 1 is right. `path(k, h)` is `k` with bits 0 to `h` cleared.
- A leaf is its value. An empty subtree is 32 zero bytes, and so is an empty tree's root.
- Two children `l` and `r` at height `h`, neither empty: `H(0x01 | h u8 | path(k, h) | l | r)`.
- One child empty: the parent is a run, `(count, base, bits)`. From a plain value `v`: `count` 1, `base =
  H(h u8 | path(k, h) | v)`, `bits` zero. From a run: the same `base` and `bits`, `count + 1` (one byte, so
  256 is 0). In both, bit `h` of `bits` is set when the child that is not empty is the right one. The
  hash of a run, which stands for it above and as the root, is `H(0x02 | base | bits | count u8)`.

A compiled proof is a list of steps on a stack of nodes. The keys it proves are taken in order, compared
as numbers from the last byte to the first:

| Step | Bytes after it | What it does |
|---|---|---|
| 0x4C | | puts the next key's leaf on the stack, at height 0 |
| 0x50 | value(32) | joins the top with this sibling, a plain value |
| 0x51 | count(1), base(32), bits(32) | joins the top with this sibling, a run |
| 0x48 | | joins the two nodes on top; they have the same height and the same parent |
| 0x4F | n(1) | joins the top `n` times with an empty sibling; 0 is 256 |

Each join raises the height by one, never above 256. At the end there is one node, at height 256, and
every key was used. Its hash is the root.
