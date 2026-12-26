# 4. Traits

<img src="pictures/04.webp" width="300" alt="Four landscapes in different colours">

Every badge is different and there are no files. The 32 bytes are thrown like dice, each byte decides one trait, and the app draws.

```js
const dice = () => crypto.getRandomValues(new Uint8Array(32))

const made = await sorus.create(signer, {
  name: 'Little landscapes', max: 1000, about: { drawing: 'landscape 1' },
  issue: [ana, joao, ana, joao].map(to => ({ to, content: dice() })),
}).send()
```

What the bytes mean. The same bytes always give the same traits:

```js
function traits(content) {
  const d = ccc.bytesFrom(content)
  return {
    sky: ['dawn', 'day', 'dusk', 'night'][d[0] % 4],
    hills: 2 + d[1] % 4,
    height: d[2],
    sun: 30 + d[3] % 50,
    place: 90 + d[4] * 1.6,
    golden: d[5] < 13, // 13 in 256, about 1 in 20
  }
}

const all = (await sorus.badgesIn(made.collection)).map(b => traits(b.content))
```

And the drawing, as an SVG:

```js
function draw(t) {
  const [top, low, light, near, far] = {
    dawn: ['#ff9e7a', '#ffe3b3', '#fff4d6', '#3d5a6c', '#c98b8b'],
    day: ['#3fa7d6', '#c9ecf5', '#fff3c4', '#1f6f50', '#9ccf9a'],
    dusk: ['#5b2a86', '#ff8c61', '#ffd86b', '#2c1a47', '#b05a7a'],
    night: ['#0f1642', '#4a3f8f', '#f7f1ff', '#0a0f2c', '#4c5a9a'],
  }[t.sky]
  const hill = i => {
    const y = 330 + i * 200 / t.hills, h = 60 + (t.height * (i + 3)) % 90, up = i % 2 ? h : -h
    const colour = `color-mix(in srgb, ${near} ${100 * i / (t.hills - 1)}%, ${far})`
    return `<path d="M0 ${y}Q150 ${y + up} 300 ${y}T600 ${y}V600H0z" style="fill:${colour}"/>`
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 600 600" width="600" height="600">
    <defs><linearGradient id="sky" x2="0" y2="1"><stop stop-color="${top}"/><stop offset=".7" stop-color="${low}"/></linearGradient></defs>
    <rect width="600" height="600" fill="url(#sky)"/>
    <circle cx="${t.place}" cy="190" r="${t.sun}" fill="${t.golden ? '#ffc400' : light}"/>
    ${Array.from({ length: t.hills }, (_, i) => hill(i)).join('')}</svg>`
}

const pictures = all.map(draw)
```

## To know

- What a trait means is in your code, and not on the chain. Publish it, and give it a name in `about`, as `landscape 1` here. If the code
  changes, change the name, or old badges will look different.
- Whoever issues throws the dice, and could throw again until a rare one comes. If that matters to people, say how you
  did it. A collection can also fix its contents before the first badge: `dna_root` in [section 6 of SPEC.md](../../SPEC.md).
- The drawing here is made of numbers only. If you put a name or any other text in an SVG, escape it.
