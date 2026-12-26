# 2. Layers in one picture

<img src="pictures/02.webp" width="300" alt="A postcard of a river town at night, with lanterns">

You have a background, a character and a hat, and want one picture. Put them together in the page, then issue the result
as in [recipe 1](01-picture.md).

The layers are pictures of the same size with a transparent background, the bottom one first:

```js browser
async function stack(layers) {
  const images = await Promise.all(layers.map(p => createImageBitmap(new Blob([p.data], { type: p.type }))))
  const canvas = new OffscreenCanvas(images[0].width, images[0].height), pen = canvas.getContext('2d')
  for (const image of images) pen.drawImage(image, 0, 0)
  const blob = await canvas.convertToBlob({ type: 'image/webp', quality: 0.85 })
  return { type: blob.type, data: new Uint8Array(await blob.arrayBuffer()) }
}
```

```js
const night = await stack([art('sky-night'), art('town'), art('bridge'), art('boat'), art('lights')])

const made = await sorus.create(signer, {
  name: 'Postcards, put together', max: 100, issue: [{ to: ana, picture: night }],
}).send()
```

## To know

- Any app shows it, with no rule to learn. Choose this one when you do not know who will show your badges.
- Every different picture is written whole. For many badges from a few drawings, [recipe 3](03-parts.md) writes each drawing once.
- Which layers it was made of is not kept. If that matters, use recipe 3.
- A browser that cannot write WebP gives PNG, and `blob.type` says so.
