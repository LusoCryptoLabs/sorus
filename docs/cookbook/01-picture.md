# 1. One picture

<img src="pictures/01.webp" width="300" alt="A postcard of a river town with a bridge and a boat">

The simplest one. The picture goes in the transaction that issues the badge, and any app reads it back with one call.

```js
const made = await sorus.create(signer, {
  name: 'Postcard',
  max: 100,
  issue: [{ to: ana, picture: art('postcard') }],
}).send()

const picture = await sorus.picture(made.collection, 1) // { type, data }, or null
```

In a page:

```js browser
function show(picture, img) {
  img.src = URL.createObjectURL(new Blob([picture.data], { type: picture.type }))
}
```

The same picture for many people is written once, for up to 32 people at a time:

```js
const postcard = art('postcard')
const more = await sorus.issue(signer, made.collection, [ana, joao].map(to => ({ to, picture: postcard }))).send()
```

## To know

- The badge has the hash of the picture, and `picture` checks one against the other. Nobody can change it later, you
  included, unless the collection is `mutable`.
- PNG, JPEG, WebP, AVIF or GIF, and up to 480,000 bytes for a whole transaction. SVG is refused, because it can carry a script.
- The fee follows the size, about 0.00001 CKB for each kilobyte. No CKB is locked for it.
- The bytes are in the chain's history and not in a cell, so reading them takes a node that keeps old transactions.
