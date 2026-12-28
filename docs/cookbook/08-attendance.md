# 8. Who was there

A badge for each person who came, which stays with them, and something it opens later: a discount, a list, the next event.

One collection for each event. People need no CKB: the badge goes to the address of their wallet, or to a passkey:

```js
const january = await sorus.create(signer, {
  name: 'Meetup, January', max: 300, bound: true, about: { place: 'Porto', date: '2027-01-15' },
}).send()
const february = await sorus.create(signer, { name: 'Meetup, February', max: 300, bound: true }).send()

const theirs = passkeyOwner(person.publicKey)
await sorus.issue(signer, january.collection, [ana, theirs], { once: true }).send()
await sorus.issue(signer, february.collection, theirs, { once: true }).send()
```

Later, somebody asks for what it opens. They sign a question, and you count:

```js
const mine = [january.collection, february.collection] // the events you know

async function timesHere(question, answer) {
  const who = whoSigned(question, answer) // add { host: 'your.domain' } in your site
  if (!who) return 0
  return new Set((await sorus.badgesOf(who)).map(b => b.collection).filter(id => mine.includes(id))).size
}

const question = `Show my meetups, ${crypto.randomUUID()}` // your server makes it, and takes each one once
const times = await timesHere(question, await signWithPasskey(question, person)) // 2
```

For something sent to everybody who came, the list is already there:

```js
const everybody = (await sorus.badgesIn(january.collection)).filter(b => b.state === 'live').map(b => b.owner)
```

## To know

- It says that a key got a badge, and not that a person was in the room. That part is yours: a code that is only on the wall, or
  somebody at the door.
- `once` counts owners. Somebody with two phones can get two.
- `everybody` has owners, which are hashes. You can give them badges. To send CKB you need an address, and a passkey has none.
- If you only need a list of who came, with no owner and nothing later, the hash of the list in any transaction is simpler.
- [`event.mjs`](../../devnet/examples/event.mjs) is a whole server for this: a page behind a QR code where people connect a Cellula Wallet or JoyID, and up to 32 people in each transaction.
