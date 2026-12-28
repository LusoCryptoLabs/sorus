# Guide

From nothing to a collection people can hold, on the CKB testnet. Every block below runs in this order in
`devnet/sdk/guide.test.mjs`. The [cookbook](cookbook/README.md) has recipes for pictures, attendance, tickets and certificates.

You need Node 22 or newer, or any bundler for the browser.

```
npm install ckb-sorus @ckb-ccc/core
```

## 1. Read

Reading needs no key and no account. The package reads the shard's transactions from a CKB node, rebuilds
the tree and compares it with the root in the live cell. On 2026-12-24 a first read of the testnet shard, with 71
transactions, took 3 to 4 seconds. After that it asks only for what is new.

```js
import { ccc } from '@ckb-ccc/core'
import { Gatherer, Lanes, Sorus, keyOwner, passkeyOwner, verify, whoSigned } from 'ckb-sorus'

const sorus = Sorus.testnet()
for (const c of await sorus.collections()) console.log(c.name, `${c.issued} of ${c.max}`, 'by', c.organizer)
```

Anyone can make a collection with any name, yours included. A name is not a proof of who made it: keep a list of the
`id`s your app trusts, and show the organizer.

## 2. Someone who signs

Whoever makes a collection needs a wallet with a little test CKB for fees. In a browser it is the signer
CCC gives after a person connects. In a script it is a key, and https://faucet.nervos.org gives test CKB:

```js
const signer = new ccc.SignerCkbPrivateKey(sorus.client, PRIVATE_KEY)
```

## 3. Make a collection and give badges to people

Anyone can make one, without asking. Each address in `issue` gets a badge. They pay nothing and need no CKB.

```js
const made = await sorus.create(signer, {
  name: 'CKB Meetup Porto',
  max: 40, // for ever: nobody can raise it, not even you
  about: { place: 'Porto', date: '2027-01-15' },
  issue: [ana, joao],
}).send()

console.log(made.collection, made.numbers) // the id, and [1, 2]
```

Every action has three endings. `build()` gives the transaction, unsigned. `check()` signs it and has a node
run the scripts, and sends nothing. `send()` sends it and waits for a block.

The people who use a shard take turns, and each turn takes about three blocks: eight people at the same moment were done in
two minutes on a local node. `send()` waits for its turn, for up to five minutes
(`send({ timeout: 60 })` for one), so one server that serves many people puts them in one transaction: `issue` takes a
list of up to 32.

If the connection falls as it is sent, nobody knows whether it went. The error has the code `pending` and the `hash`: ask
your node for it with `sorus.client.getTransactionNoCache(hash)` before you send again. To issue again without giving
anybody two, add `once`: `issue(signer, id, people, { once: true })` leaves out who already has a badge of the collection.
It is off unless you ask for it. It looks at owners, and somebody with two keys is two. It does not know your orders: somebody who buys twice gets one, and
somebody who gave theirs away gets another. To count orders, issue each one to a key of its own (section 6).

More badges later, with a picture kept on chain. The picture's bytes go in the transaction, so a bigger
one costs a bigger fee, about 0.00001 CKB for each kilobyte:

```js
const more = await sorus.issue(signer, made.collection, maria, {
  picture: { type: 'image/webp', data: pictureBytes },
}).send()

const picture = await sorus.picture(made.collection, more.numbers[0]) // { type, data }
```

In a list each person can have their own: `[{ to: ana, picture: a }, { to: joao, picture: b }]`.

Options of `create`, fixed for ever when the collection is made:

| | |
|---|---|
| `royalty` | your part of each sale, in hundredths of a percent: `500` is 5% |
| `bound` | the badge stays with its owner, as for who was at an event |
| `revocable` | you can cancel a badge, as for a ticket that was refunded |
| `recoverable` | you can move a badge to another owner, for people who lose their key |
| `mutable` | you can change a badge's content |

The last three are powers over what other people hold. They are written in every badge, and an app should show them.
This is how the organizer uses them:

```js
const tickets = await sorus.create(signer, {
  name: 'Concert', max: 300, revocable: true, recoverable: true, mutable: true, issue: [ana, ana, joao],
}).send()

await sorus.revoke(signer, tickets.collection, 1).send() // cancelled, for ever
await sorus.recover(signer, tickets.collection, 2, maria).send() // ana lost her key
await sorus.change(signer, tickets.collection, 3, { picture: { type: 'image/png', data: pictureBytes } }).send()
```

Only the organizer can do these, and not the issuer it named, so a server that cancels tickets by itself needs the
organizer's key. Tickets that are never sold for more than you allow are `bound` and `recoverable`: their owners cannot
move them, and you move one when a resale goes through your own box office.

`revoke` and the others take one number or up to 32. A badge is `live`, `burned`, `revoked` or `exported`, and only `live`
is good. Whatever the rules, its owner can burn it or export it to another shard, and then it is no longer live here.

`handOver(signer, id, { issuer })` lets another address issue too, for a till or a server. `handOver(signer, id, { to })`
gives the whole collection to another organizer, and the issuer stays: add `issuer: null` to end that too.

A name has up to 80 letters, and a transaction with its pictures up to 480,000 bytes. `organizer`, `issuer` and `owner` are
always 32 bytes, the hash of a lock: compare them with `await sorus.owner(address)`.

## 4. Show what a person has

```js
for (const b of await sorus.badgesOf(ana)) {
  const c = await sorus.collection(b.collection)
  if (c) console.log(`${c.name} number ${b.number} of ${c.max}`)
}
```

Anyone can give anyone a badge, wanted or not. Show the collections you know, and the rest apart. Pictures come from
strangers too: the package gives only png, jpeg, webp, avif and gif.

## 5. Give, sell, buy, burn

The signer is the owner, or the buyer. Prices are in CKB.

```js
await sorus.give(anaSigner, made.collection, 1, maria).send()

await sorus.sell(joaoSigner, made.collection, 2, { price: '200' }).send()
await sorus.buy(anaSigner, made.collection, 2, { most: '200' }).send() // the most it may cost

await sorus.burn(anaSigner, made.collection, 2).send() // final: number 2 is never issued again
```

The buyer pays the seller in the same transaction, and the royalty goes to the organizer. A payment on CKB is a
cell, and a cell holds at least about 61 CKB. So a price under 61 CKB, or a royalty under 61 CKB, costs the
buyer the difference: 200 CKB with a 5% royalty costs 251, and 5 CKB with a royalty costs 122. For small prices, take the
payment outside the chain and give the badge when it is paid. `most` counts all of it. For the same reason a wallet that
acts needs about 62 CKB, and gets them back but for the fee.

## 6. An owner with only a passkey

A person with a phone and no wallet can own a badge. Their owner is their passkey's public key. In the
page:

```js browser
const enc = new TextEncoder()
const created = await navigator.credentials.create({ publicKey: {
  challenge: crypto.getRandomValues(new Uint8Array(32)),
  rp: { name: 'My event' },
  user: { id: crypto.getRandomValues(new Uint8Array(16)), name: 'me', displayName: 'me' },
  pubKeyCredParams: [{ type: 'public-key', alg: -7 }], // P-256
  authenticatorSelection: { residentKey: 'required', userVerification: 'preferred' },
} })
const publicKey = hex(new Uint8Array(created.response.getPublicKey()).slice(-64))
const person = { credential: hex(new Uint8Array(created.rawId)), publicKey } // keep both on your server

async function signWithPasskey(text, person) {
  const { response } = await navigator.credentials.get({ publicKey: {
    challenge: enc.encode(text), // the text itself: the scripts read it
    allowCredentials: [{ type: 'public-key', id: bytes(person.credential) }],
  } })
  const message = [...new Uint8Array(response.authenticatorData), ...new Uint8Array(response.clientDataJSON)]
  return { publicKey: person.publicKey, message: hex(message), signature: hex(new Uint8Array(response.signature)) }
}

function hex(bytes) { return '0x' + [...bytes].map(b => b.toString(16).padStart(2, '0')).join('') }
function bytes(hex) { return Uint8Array.from(hex.slice(2).match(/../g), b => parseInt(b, 16)) }
```

In TypeScript, `created` and the answer of `get` are `as PublicKeyCredential`, and `response` is `as
AuthenticatorAttestationResponse` in the first and `as AuthenticatorAssertionResponse` in the second.

A browser gives the public key only once, when the passkey is made, and a second `create` makes a second owner. So keep
`person` in the page too, and do not ask twice. Keep it on your server: when they come back,
`passkeyOwner(person.publicKey)` finds their badges and `signWithPasskey` signs with the same passkey. Without the public
key nobody can say which badges are theirs.

Issue a badge to it, as to anyone:

```js
const theirs = await sorus.issue(signer, made.collection, passkeyOwner(person.publicKey)).send()
const number = theirs.numbers[0]
```

To give it away they sign a text that says what happens. Your server, or anyone, sends it and pays the
fee. The phone asks for a finger or a face and does not show the text, so your
page shows what is about to happen. Whoever sends it cannot change it: another receiver, or the same text twice, is
refused by the scripts.

```js
const request = await sorus.text('give', made.collection, number, { to: maria })
const signed = await signWithPasskey(request.text, person) // in the page
await sorus.carry(signer, request, signed).send() // on the server
```

A text is good for an hour, or for `seconds`: `text('give', id, number, { to, seconds: 600 })`, and `0` is no limit. The clock is the shard's last
block, so in a shard nobody uses it can still be sent later, until the badge changes. `carry` also takes a list of
texts and a list of who signed them, and sends up to 32 in one transaction.

They sell and burn the same way: `text('sell', id, number, { price: '200', payTo })`, `text('unlist', id, number)` and
`text('burn', id, number)`. A passkey cannot hold CKB, so `payTo` is the address that is paid. To buy for a passkey, your
server pays: `buy(signer, id, number, { most: '200', to: passkeyOwner(person.publicKey) })`.

A CKB key can own a badge the same way, with no CKB in it. This helps when you only have somebody's e-mail: your server
makes a key for the order, issues to it, and when the person opens the link it signs the give to their passkey or wallet.
Until then the badge is in your hands, so say so.

```js
const orderKey = new ccc.SignerCkbPrivateKey(sorus.client, ORDER_KEY) // one for each order, kept by your server
const order = await sorus.issue(signer, made.collection, keyOwner(orderKey.publicKey), { once: true }).send()

const claim = await sorus.text('give', made.collection, order.numbers[0], { to: passkeyOwner(person.publicKey) })
const { signature } = await orderKey.signMessage(claim.text)
await sorus.carry(signer, claim, { publicKey: orderKey.publicKey, signature }).send()
```

Two people change badges with each other in one transaction, so that nobody goes first. One signs a text that says which badge
they want for theirs, and the other gives it with their wallet:

```js
const pair = await sorus.create(signer, { name: 'Pair', max: 2, issue: [ana, passkeyOwner(person.publicKey)] }).send()
const wanted = await sorus.text('swap', pair.collection, 2, { for: { number: 1 } }) // badge 2 for badge 1
await sorus.swap(anaSigner, wanted, await signWithPasskey(wanted.text, person)).send()
```

When both have a passkey each signs a text for the badge of the other, and your server sends the two:
`swap(signer, [one, other], [signedOne, signedOther])`. If either badge changed since, neither moves. Two people who both use
a wallet cannot do it in one transaction, because an address signs no text.

A passkey belongs to one site's domain, and a badge whose passkey is lost is lost, unless the collection
is `recoverable`.

For most apps the badge should go to a wallet instead: its key works in every site, and the Cellula Wallet also shows the
badge (on testnet). JoyID and the Cellula Wallet open with a fingerprint too, and need no CKB to receive. `devnet/examples/event.mjs` does this: a page
behind a QR code, where people connect one of the two, and a server that gives badges out up to 32 at a time.

## 7. Prove a badge to somebody who does not trust you

```js
const proof = await sorus.proof(made.collection, 1) // plain JSON: send it to them

const root = await sorus.root() // they read this from a node of their own
const proven = verify(proof, root)
if (proven?.badge.state === 'live') console.log(proven.badge.number, proven.badge.owner, proven.collection.name)
```

`verify` gives what is proven, or `null`. A changed owner, number, state or collection gives `null`. Look at `state`: a
cancelled badge has a good proof too, and it says `revoked`. Never check against `proof.root`: that only shows it was true once.
An old proof gives `null` as a false one does, so ask for a new one before you say no.

A proof is good until anybody uses the shard, a few seconds in busy times. So it is something to make when it is asked
for, and not to print. On paper, print the collection's id and the number, and let the page behind the link ask for a new
one.

It proves whose badge it is, and not who is in front of you. For that, they sign a text of yours with that key. Put in it a
number you use once, so that nobody shows an old answer:

```js
const question = 'Door of the meetup, ' + crypto.randomUUID()
const answer = await signWithPasskey(question, person) // in the page
const who = whoSigned(question, answer) // the owner, or null. Add { host: 'your.domain' }
const theirsNow = who && (await sorus.badgesOf(who)).some(b => b.collection === made.collection)
```

`{ host }` refuses what was signed on another site. Which tickets went in is your own list. For a door with no
network, save what `badgesIn(id)` gives before it opens.

## 8. Many people at once

A `Gatherer` runs on your server, with a CKB key that pays. You hand it people who get a badge, and texts people signed, as
they come. It puts them in as few transactions as it can and does not wait for one to be in a block before the next.

```js
const { shard } = await sorus.createShard(signer) // a shard of its own: a crowd would keep others waiting
const own = new Sorus({ client: sorus.client, shard, deps: sorus.deps })
const party = await own.create(signer, { name: 'Party', max: 500 }).send()

const gatherer = await new Gatherer(own, signer).start() // sets 200 CKB apart to pay fees from
const handed = await gatherer.issue(party.collection, [ana, joao, passkeyOwner(person.publicKey)], { once: true })
for (const t of handed) await t.finished
console.log(handed[2].state, handed[2].number) // 'done', and which badge

const gift = await own.text('give', party.collection, handed[2].number, { to: maria, seconds: 0 })
const sent = await gatherer.carry(gift, await signWithPasskey(gift.text, person)).finished
if (sent.state === 'refused') console.log(sent.why)
await gatherer.stop()
```

- What is wrong in itself is an error at once. What the shard refuses is a ticket with the state `refused` and `why`.
- It keeps nothing on disk. Write down what people hand you, and after a restart hand it over again: a signed text acts only
  once, and `once` finds who has a badge. Without `once`, an issue handed over again gives another badge.
- `seconds: 0` makes a text with no time limit, good until the badge changes. Those go in one transaction after another, and the
  others wait for a block each time. In a crowd use `0`.
- It pays from cells it set apart, and sets more apart when they run out. It is best with a key that does nothing else: name it with
  `handOver(signer, id, { issuer })`.
- `gatherer.ticket(id)` finds a ticket again, for an hour, and `JSON.stringify` gives what to answer to a page.

One shard is one cell, and there is a limit to what goes in a block. For more, one collection is made over several shards, and each has a
part of the numbers: with two, 1, 3, 5 are in the first and 2, 4, 6 in the second.

```js
const second = await sorus.createShard(signer)
const lanes = new Lanes({ client: sorus.client, shards: [shard, second.shard], deps: sorus.deps }) // the order counts: keep it
const festival = await lanes.create(signer, { name: 'Festival', max: 20000 }) // one transaction for each shard

const gate = await new Gatherer(lanes, signer).start()
const passes = await gate.issue(festival.collection, [ana, joao, maria], { once: true })
await Promise.all(passes.map(t => t.finished)); await gate.stop()

const whole = await lanes.collection(festival.collection) // max 20000, issued 3
await lanes.give(anaSigner, festival.collection, passes[0].number, joao).send()
```

`Lanes` has the calls of `Sorus`, with the numbers of the whole collection, and somebody who knows only one of the shards finds the
others with `Lanes.of(sorus, id)`. If `create` stops half way, the same call goes on. Three things are different: badges
in different shards cannot be swapped, `revoke`, `recover` and `change` take numbers of one shard at a time, and a proof is checked
against the root of its shard, `await lanes.root(proof.lane)`, and says the number the badge has there: `lanes.number(proof.lane, n)`.

## Before you build on it

- It is on testnet only, and its data can be replaced at any time.
- **What you write is public for ever**: owners, what they had and when, names and pictures. Deleting is not possible, and
  burning does not erase. Do not put a person's name, e-mail or anything about them in a collection or a picture. A `content` made from them, even a
  hash, still points at them.
- A shard is one cell, and those who use it take turns. Issue to up to 32 people at a time, and send the texts people
  sign in lists, or let a `Gatherer` do both. It keeps a shard busy, so an app that runs one uses a shard of its own.
- When a shard is crowded for long it asks a toll, which doubles as the crowd goes on. `send()` pays 1 CKB at most, and
  `send({ maxToll })` changes that. With code `toll`, wait a little.
- An app with much use can have a shard of its own: `const { shard } = await sorus.createShard(signer)`, and from then on
  `new Sorus({ client: sorus.client, shard, deps: sorus.deps })`. Keep `shard`. About 172 CKB stay in its cell for ever, and
  badges of different shards cannot be swapped.
- The first read goes through every transaction of the shard, about 45 ms each from a public node on 2026-12-24. Above some
  hundreds, run a reader and check its answers with `ask` (`docs/READER.md`).
- Several shards take more at once (section 8). Outside a `Gatherer`, use one wallet for each: a wallet sends one transaction at a time.
- A signed text is for owners that are a key or a passkey. Who owns a badge at an address acts with its wallet, so two
  addresses cannot swap in one transaction. One of them can sell to the other, with `only`.
- Every error is a `SorusError` with a `code` (`funds`, `busy`, `not-owner`, ...). The types have the list. `funds` means the
  wallet has no cell with enough CKB: about 62 for one that acts, more to issue with pictures.
- `sorus.history(id, number)` gives what happened to a badge, with the transaction of each step.
- What another script must see as a cell, or an object that must carry its own CKB, is better as a Spore.
- `sorus.act(signer, make)` sends any other action of `SPEC.md`: open mints, falling prices, tokens, moves between
  shards. `raw` builds them, and `devnet/sdk/local.test.mjs` has an example.
