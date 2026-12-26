# 9. A ticket and a door

A ticket that you can cancel and move, that nobody sells outside your box office, and that goes in once.

```js
const concert = await sorus.create(signer, {
  name: 'Concert', max: 300, bound: true, revocable: true, recoverable: true,
  about: { date: '2027-03-06' }, issue: [ana, passkeyOwner(person.publicKey), joao],
}).send()

await sorus.revoke(signer, concert.collection, 3).send() // that ticket was refunded
await sorus.recover(signer, concert.collection, 1, joao).send() // ana's was sold to joao, at your price
```

At the door the phone signs, and your list says who already went in:

```js
const inside = new Set() // keep it on disk

async function enter(question, answer) {
  const who = whoSigned(question, answer) // add { host: 'your.domain' } in your site
  if (!who) return 'this is not a good signature'
  const tickets = (await sorus.badgesOf(who)).filter(b => b.collection === concert.collection)
  if (!tickets.length) return 'no ticket'
  const ticket = tickets.find(b => !inside.has(b.number))
  if (!ticket) return 'already inside'
  inside.add(ticket.number)
  return `welcome, number ${ticket.number}`
}

const ask = () => `Door of the concert, ${crypto.randomUUID()}` // your server makes it, and takes each one once
const one = ask(), first = await enter(one, await signWithPasskey(one, person))
const two = ask(), second = await enter(two, await signWithPasskey(two, person))
```

## To know

- Who went in is on your list and not on the chain. It is faster, and nobody else sees it.
- For a door with no network, save what `badgesIn(id)` gives before it opens, and look there for the owner. A ticket cancelled
  after that still goes in.
- `bound` stops a sale on the chain. It does not stop somebody from lending their phone.
- `revocable` and `recoverable` are written in every ticket. People should see them before they pay.
- A CKB address cannot answer this question. For a door, give the tickets to a passkey.
