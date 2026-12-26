# 6. Something to add later

<img src="pictures/06.webp" width="300" alt="A postcard before and after lanterns were added">

The badge a person has gets something new: a hat, a medal, the lanterns of the summer party. Its number and its owner stay, and
only its recipe changes.

This starts from the parts of [recipe 3](03-parts.md), in a `mutable` collection:

```js
const me = (await signer.getRecommendedAddressObj()).toString()
const names = ['sky-night', 'town', 'bridge', 'boat', 'lights']
const parts = await sorus.create(signer, {
  name: 'Parts of a postcard that grows', max: 255, issue: names.map(name => ({ to: me, picture: art(name) })),
}).send()

const recipe = numbers => Uint8Array.from({ length: 32 }, (_, i) => numbers[i] ?? 0)
const cards = await sorus.create(signer, {
  name: 'A postcard that grows', max: 100, mutable: true, about: { parts: parts.collection },
  issue: [{ to: ana, content: recipe([1, 2, 3, 4]) }],
}).send()
```

Ana came to the party, so her postcard gets part 5:

```js
async function add(number, part) {
  const { content } = await sorus.badge(cards.collection, number)
  const has = [...ccc.bytesFrom(content)].filter(n => n)
  if (has.includes(part) || has.length === 32) return null
  return sorus.change(signer, cards.collection, [{ number, content: recipe([...has, part]) }]).send()
}

const before = await sorus.badge(cards.collection, 1)
await add(1, 5)
const after = await sorus.badge(cards.collection, 1)
console.log(after.changes) // 1
```

## To know

- `mutable` is a power you keep over what other people hold. It is written in every badge, and an app should show it. Only the
  organizer has it, so a person who wants another hat asks you.
- A change ends a sale that was open, and any text signed before it, so nobody buys a badge that turned into another.
- `sorus.history(id, number)` gives the transaction of each change.
- Up to 32 badges change in one transaction: give `change` a longer list.
