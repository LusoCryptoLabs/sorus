# 3. Parts on chain

<img src="pictures/03.webp" width="300" alt="Four postcards, each with other parts">

Each drawing is written on chain once, and each badge says which ones it uses. A badge has 32 bytes of its own, enough for the
numbers of up to 32 parts, so nothing is kept outside the chain.

First the parts. They are badges too, of a collection of yours, and you keep them:

```js
const me = (await signer.getRecommendedAddressObj()).toString()
const names = ['sky-day', 'sky-night', 'town', 'bridge', 'boat', 'lights'] // part 1, 2, 3...

const parts = await sorus.create(signer, {
  name: 'Postcard parts', max: 255, issue: names.map(name => ({ to: me, picture: art(name) })),
}).send()
```

Then the badges. Each says its parts, the bottom one first, and the collection says where the parts are:

```js
const recipe = numbers => Uint8Array.from({ length: 32 }, (_, i) => numbers[i] ?? 0)

const cards = await sorus.create(signer, {
  name: 'Postcards', max: 1000,
  about: { parts: parts.collection, how: 'each byte of the content is the number of a part, bottom first, 0 is none' },
  issue: [
    { to: ana, content: recipe([1, 3, 4, 5]) },
    { to: joao, content: recipe([2, 3, 4, 5, 6]) },
    { to: ana, content: recipe([1, 3, 5]) },
    { to: joao, content: recipe([2, 3, 4]) },
  ],
}).send()
```

An app reads the parts and puts them together with `stack` of [recipe 2](02-layers.md):

```js
async function layersOf(badge) {
  const { about } = await sorus.collection(badge.collection)
  const numbers = [...ccc.bytesFrom(badge.content)].filter(n => n)
  return Promise.all(numbers.map(n => sorus.picture(about.parts, n)))
}

const picture = await stack(await layersOf(await sorus.badge(cards.collection, 2)))
```

## To know

- A new badge costs the fee of an action and writes no picture, however many drawings it uses.
- The parts here are not `mutable`, so what a badge looks like cannot change. Make them `mutable` and one change
  reaches every badge that uses the part. Tell people if you do.
- An app that does not know this rule sees a badge with no picture. `about.how` is there for whoever writes the next app.
- Two badges can have the same parts. To make each combination only once, keep a list where you issue: the scripts do not check it.
