# 5. A picture in pieces

<img src="pictures/05.webp" width="300" alt="A postcard with one quarter still missing">

Four meetups, four pieces of one picture. A person gets a piece each time they come, and whoever comes to all four has the whole.

First the picture, cut in four:

```js browser
async function cut(picture) { // top left, top right, bottom left, bottom right
  const image = await createImageBitmap(new Blob([picture.data], { type: picture.type })), w = image.width / 2, h = image.height / 2
  return Promise.all([0, 1, 2, 3].map(async i => {
    const canvas = new OffscreenCanvas(w, h)
    canvas.getContext('2d').drawImage(image, -(i % 2) * w, -Math.floor(i / 2) * h)
    const blob = await canvas.convertToBlob({ type: 'image/webp', quality: 0.85 })
    return { type: blob.type, data: new Uint8Array(await blob.arrayBuffer()) }
  }))
}
```

Each meetup is a collection, with its own piece. `bound` keeps a piece with the person who was there:

```js
const pieces = await cut(art('postcard'))
const meetups = [] // the ids, in order: your app keeps this list
for (const n of [1, 2, 3, 4]) {
  const made = await sorus.create(signer, { name: `Meetup ${n} of 4`, max: 200, bound: true }).send()
  meetups.push(made.collection)
}
```

At each door. With `once` nobody gets two, also when you ask twice:

```js
const come = (i, people) => sorus.issue(signer, meetups[i], people, { picture: pieces[i], once: true }).send()

await come(0, [ana, joao])
await come(1, [ana])
await come(3, [ana, joao])
```

What a person has so far, with `null` where a piece is missing:

```js
async function piecesOf(owner) {
  const held = await sorus.badgesOf(owner)
  return Promise.all(meetups.map(id => {
    const badge = held.find(b => b.collection === id)
    return badge ? sorus.picture(id, badge.number) : null
  }))
}

const soFar = await piecesOf(ana)
```

```js browser
async function grid(pieces, size = 600) {
  const canvas = new OffscreenCanvas(size, size), pen = canvas.getContext('2d'), half = size / 2
  for (const [i, p] of pieces.entries()) {
    const x = (i % 2) * half, y = Math.floor(i / 2) * half
    if (p) pen.drawImage(await createImageBitmap(new Blob([p.data], { type: p.type })), x, y, half, half)
    else { pen.fillStyle = '#d9d4ca'; pen.fillRect(x, y, half, half) }
  }
  const blob = await canvas.convertToBlob({ type: 'image/webp', quality: 0.85 })
  return { type: blob.type, data: new Uint8Array(await blob.arrayBuffer()) }
}
```

```js
const picture = await grid(soFar)
```

Something for those who have all four, given once:

```js
const prize = await sorus.create(signer, { name: 'All four', max: 200, bound: true }).send()

async function claim(owner) {
  if ((await piecesOf(owner)).includes(null)) return null
  return sorus.issue(signer, prize.collection, owner, { once: true }).send()
}

await come(2, [ana])
const anaGot = await claim(ana), joaoGot = await claim(joao) // joao has two of the four: null
```

## To know

- Your server does the counting, from what the chain says. The scripts do not know that the four belong together.
- Without `bound`, friends can pass one set around and each claim the prize. For pieces people can trade, use
  [recipe 7](07-trade-in.md), where a set is used up.
- Look for your own ids, as `piecesOf` does, and never for names: anyone can make a `Meetup 3 of 4`.
- `claim` gives the prize to whoever has the pieces, and does not ask who called it. If what you give is not a badge, have
  them sign first, as in [recipe 8](08-attendance.md).
