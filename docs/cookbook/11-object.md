# 11. A watch and its papers

A watch, a bicycle, a print: the maker gives a certificate with the thing, and it goes to the next owner when the thing is sold.

The papers have the serial number that is on the watch, and the badge has their hash. The random line stops people from
trying serial numbers until one fits:

```js
const encode = text => new TextEncoder().encode(text)
const papers = encode(`Atlas 38, serial 004217\n${crypto.randomUUID()}\n`) // or the bytes of a PDF

const watches = await sorus.create(signer, {
  name: 'Atlas 38', max: 10000, revocable: true, issue: [{ to: ana, content: ccc.hashCkb(papers) }],
}).send()
```

Joao wants to buy it. He compares the serial number with the watch, and asks who holds the certificate. The id of the
collection comes from the maker's site, and not from Ana:

```js
async function holder(papers, number) {
  const b = await sorus.badge(watches.collection, number)
  return b?.state === 'live' && b.content === ccc.hashCkb(papers) ? b.owner : null
}

const before = await holder(papers, 1) // the same as await sorus.owner(ana)
const forged = await holder(encode('Atlas 38, serial 009999'), 1) // null
```

Ana hands over the watch, the papers and the badge:

```js
await sorus.give(anaSigner, watches.collection, 1, joao).send()
const after = await holder(papers, 1) // the same as await sorus.owner(joao)
```

If the watch is reported stolen, the maker can cancel its certificate:

```js
await sorus.revoke(signer, watches.collection, 1).send()
const cancelled = await holder(papers, 1) // null
```

## To know

- The chain says who holds the certificate. It does not see the watch, so somebody can sell one without the other.
- The maker decides what is genuine, and must not issue two certificates for one serial number. The scripts do not check that.
- `revocable` is a power over what other people paid for. Leave it out if you will not use it, and say when you do.
- To pay in the same transaction, use `sell` with `only`, as in [section 5 of the guide](../GUIDE.md#5-give-sell-buy-burn).
- Every owner a certificate had is public for ever.
