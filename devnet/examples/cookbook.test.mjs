// Runs the blocks of docs/cookbook as they are written, page by page, on a throwaway local node. What uses a canvas or a
// passkey runs in Chromium.   PLAYWRIGHT=<path to playwright> node --test examples/cookbook.test.mjs
// PICTURES=1 writes the pictures of the pages again. ONLY=03 runs one page.
import test, { after } from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { createRequire } from 'node:module'
import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { ccc } from '@ckb-ccc/core'
import { local } from '../shard/local.mjs'
import * as pkg from '../sdk/index.mjs'

const here = p => new URL('../../docs/cookbook/' + p, import.meta.url), text = p => readFileSync(here(p), 'utf8').replaceAll('\r', ''), b64 = d => Buffer.from(d).toString('base64')
const pages = readdirSync(here('')).filter(f => /^\d\d-.*\.md$/.test(f)), blocksOf = md => [...md.matchAll(/^```js( \w+)?\n([\s\S]*?)^```/gm)].map(m => ({ kind: m[1]?.trim(), code: m[2] }))
/** What a block names at its first level. */
const names = code => [...code.matchAll(/^(?:async )?function (\w+)/gm)].map(m => m[1]).concat([...code.matchAll(/^(?:const|let) (.*)$/gm)].flatMap(m => [...m[1].matchAll(/(?:^|, )(\w+) = /g)].map(x => x[1])))
const art = name => ({ type: 'image/webp', data: new Uint8Array(readFileSync(here(`art/${name}.webp`))) })

const { client, people, deps, shard } = await local(), [, signer, anaSigner, joaoSigner] = people, sorus = new pkg.Sorus({ client, shard: await shard(), deps }), at = async s => (await s.getRecommendedAddressObj()).toString(), ana = await at(anaSigner), joao = await at(joaoSigner)
const web = createServer((q, r) => r.setHeader('content-type', 'text/html').end('<title>cookbook</title>')); await new Promise(r => web.listen(0, r))
const browser = await createRequire(import.meta.url)(process.env.PLAYWRIGHT ?? 'playwright').chromium.launch(), page = await browser.newPage(), cdp = await page.context().newCDPSession(page)
after(async () => { await browser.close(); web.close(); setTimeout(() => process.exit(), 500) })
await cdp.send('WebAuthn.enable'); await cdp.send('WebAuthn.addVirtualAuthenticator', { options: { protocol: 'ctap2', transport: 'internal', hasResidentKey: true, hasUserVerification: true, isUserVerified: true } })
await page.goto(`http://localhost:${web.address().port}/`)
const guide = blocksOf(readFileSync(new URL('../../docs/GUIDE.md', import.meta.url), 'utf8').replaceAll('\r', '')).find(b => b.kind === 'browser').code
const person = await page.evaluate(`(async () => { ${guide}\n window.signWithPasskey = signWithPasskey; return person })()`), signWithPasskey = (t, who) => page.evaluate(([x, y]) => window.signWithPasskey(x, y), [t, who])

// what the pages mark as `browser` lives there, and is called from here. Bytes go across as base64
const drawing = blocksOf(pages.map(text).join('\n')).filter(b => b.kind === 'browser').map(b => b.code)
for (const code of drawing) await page.evaluate(`(() => { ${code}\n Object.assign(window, { ${names(code).join(', ')} }) })()`)
await page.evaluate(() => {
  window.open_ = x => (x?.b64 !== undefined ? Uint8Array.from(atob(x.b64), c => c.charCodeAt(0)) : Array.isArray(x) ? x.map(open_) : x && typeof x === 'object' ? Object.fromEntries(Object.entries(x).map(([k, v]) => [k, open_(v)])) : x)
  window.shut = x => (x instanceof Uint8Array ? { b64: btoa(Array.from(x, c => String.fromCharCode(c)).join('')) } : Array.isArray(x) ? x.map(shut) : x && typeof x === 'object' ? Object.fromEntries(Object.entries(x).map(([k, v]) => [k, shut(v)])) : x)
  window.load = async src => { const i = new Image(); i.src = src; await i.decode(); return i }
})
const shut = x => (x instanceof Uint8Array ? { b64: b64(x) } : Array.isArray(x) ? x.map(shut) : x && typeof x === 'object' ? Object.fromEntries(Object.entries(x).map(([k, v]) => [k, shut(v)])) : x)
const open = x => (x?.b64 !== undefined ? new Uint8Array(Buffer.from(x.b64, 'base64')) : Array.isArray(x) ? x.map(open) : x && typeof x === 'object' ? Object.fromEntries(Object.entries(x).map(([k, v]) => [k, open(v)])) : x)
const inPage = Object.fromEntries(drawing.flatMap(names).map(n => [n, async (...a) => open(await page.evaluate(async ([n, a]) => shut(await window[n](...open_(a))), [n, shut(a)]))]))

const src = p => (typeof p === 'string' ? 'data:image/svg+xml;base64,' + b64(p) : `data:${p.type};base64,` + b64(p.data))
/** The picture of a page: one, or several side by side. A string is an SVG. */
async function keep(name, list, across = 1) {
  const out = await page.evaluate(async ([list, across]) => {
    const down = Math.ceil(list.length / across), gap = 12, w = (600 - gap * (across - 1)) / across, c = new OffscreenCanvas(600, w * down + gap * (down - 1)), g = c.getContext('2d')
    for (const [i, s] of list.entries()) g.drawImage(await load(s), (i % across) * (w + gap), Math.floor(i / across) * (w + gap), w, w)
    return shut(new Uint8Array(await (await c.convertToBlob({ type: 'image/webp', quality: 0.85 })).arrayBuffer()))
  }, [list.map(src), across])
  if (process.env.PICTURES) writeFileSync(here(`pictures/${name}.webp`), open(out)); assert.ok(existsSync(here(`pictures/${name}.webp`)))
}
/** How far two pictures are from each other, on average, from 0 to 255. */
const apart = (...two) => page.evaluate(async list => {
  const [x, y] = await Promise.all(list.map(async s => { const g = new OffscreenCanvas(200, 200).getContext('2d'); g.drawImage(await load(s), 0, 0, 200, 200); return g.getImageData(0, 0, 200, 200).data }))
  return x.reduce((n, v, i) => n + Math.abs(v - y[i]), 0) / x.length
}, two.map(src))

const checks = {
  '01': async ({ made, picture, more }) => {
    assert.deepEqual(picture, art('postcard')); assert.deepEqual(more.numbers, [2, 3]); assert.deepEqual(await sorus.picture(made.collection, 3), art('postcard'))
    assert.ok(more.tx.toBytes().length < art('postcard').data.length * 1.5, 'one picture for two people is written once')
    assert.equal(await page.evaluate(async p => { const i = new Image(); show(open_(p), i); await i.decode(); return i.naturalWidth }, shut(picture)), 600); await keep('01', [picture])
  },
  '02': async ({ made, night }) => { const got = await sorus.picture(made.collection, 1); assert.deepEqual(got, night); assert.ok(await apart(got, art('postcard')) > 10); await keep('02', [got]) },
  '03': async ({ cards, layersOf, picture, parts }) => {
    const all = []; for (const b of await sorus.badgesIn(cards.collection)) all.push(await inPage.stack(await layersOf(b)))
    assert.equal((await sorus.badgesIn(parts.collection)).length, 6); assert.ok(cards.tx.toBytes().length < 6000, 'no picture is written with the cards')
    const day = await inPage.stack(['sky-day', 'town', 'bridge', 'boat'].map(art)), night = await inPage.stack(['sky-night', 'town', 'bridge', 'boat', 'lights'].map(art))
    assert.deepEqual(all[0], day); assert.deepEqual(picture, night); assert.ok(await apart(day, night) > 10); await keep('03', all, 2)
  },
  '04': async ({ made, all, pictures, traits, draw }) => {
    assert.equal(new Set(pictures).size, 4); assert.deepEqual(traits((await sorus.badge(made.collection, 1)).content), all[0]); assert.ok(await apart(pictures[0], pictures[1]) > 0)
    // the page shows four that were chosen, so that it is the same picture every time
    await keep('04', [[0, 1, 90, 25, 30, 99], [1, 2, 200, 10, 180, 99], [2, 3, 140, 45, 120, 99], [3, 1, 60, 5, 60, 2]].map(d => draw(traits(Uint8Array.from({ length: 32 }, (_, i) => d[i] ?? 0)))), 2)
  },
  '05': async ({ soFar, picture, anaGot, joaoGot, piecesOf, claim }) => {
    assert.deepEqual(soFar.map(Boolean), [true, true, false, true]); assert.deepEqual(anaGot.numbers, [1]); assert.equal(joaoGot, null)
    assert.ok(await apart(picture, art('postcard')) > 10); assert.ok(await apart(await inPage.grid(await piecesOf(ana)), art('postcard')) < 5); await assert.rejects(claim(ana), e => e.code === 'exists'); await keep('05', [picture])
  },
  '06': async ({ before, after, add, parts }) => {
    assert.equal(after.changes, 1); assert.equal(after.owner, before.owner); assert.equal(await add(1, 5), null)
    const look = async b => inPage.stack(await Promise.all([...ccc.bytesFrom(b.content)].filter(n => n).map(n => sorus.picture(parts.collection, n)))), two = [await look(before), await look(after)]
    assert.ok(await apart(...two) > 1); await keep('06', two, 2)
  },
  '07': async ({ pieces, whole, owner, exchange, numbers, kind }) => {
    const wholes = async () => (await sorus.badgesOf(owner)).filter(b => b.collection === whole.collection).map(b => b.number)
    assert.deepEqual((await sorus.badgesIn(pieces.collection)).map(b => b.state), ['revoked', 'revoked', 'revoked', 'live', 'revoked']); assert.deepEqual(await wholes(), [1])
    // a set that was used, somebody else's pieces, and a set with two alike give nothing
    await assert.rejects(exchange(numbers, owner), /revoked/); const [a, b, c, d, e] = (await sorus.issue(signer, pieces.collection, [1, 2, 3, 3, 4].map(n => ({ to: ana, content: kind(n) }))).send()).numbers
    await assert.rejects(exchange([a, b, c, e], owner), /not all yours/); await assert.rejects(exchange([a, b, c, d], await sorus.owner(ana)), /one of each/); assert.equal((await sorus.collection(whole.collection)).issued, 1)
    await exchange([a, b, c, e], await sorus.owner(ana)); assert.equal((await sorus.collection(whole.collection)).issued, 2); await keep('07', await inPage.cut(art('postcard')), 2)
  },
  '08': async ({ times, everybody, theirs, timesHere }) => {
    assert.equal(times, 2); assert.deepEqual([...everybody].sort(), [await sorus.owner(ana), theirs].sort()); assert.equal(await timesHere('another question', await signWithPasskey('a question', person)), 0)
  },
  '09': async ({ concert, first, second, enter }) => {
    assert.equal(first, 'welcome, number 2'); assert.equal(second, 'already inside'); assert.equal(await enter('another question', await signWithPasskey('a question', person)), 'this is not a good signature')
    assert.deepEqual((await sorus.badgesIn(concert.collection)).map(b => b.state), ['live', 'live', 'revoked']); assert.equal((await sorus.badge(concert.collection, 1)).owner, await sorus.owner(joao)); await assert.rejects(sorus.give(joaoSigner, concert.collection, 1, ana).check(), e => e.code === 'bound')
  },
  10: async ({ good, changed, afterwards, isGood, proof, diploma, course }) => { assert.deepEqual([good, changed, afterwards], [true, false, false]); assert.equal(isGood(diploma, proof, await sorus.root(), course.collection), false) },
  11: async ({ before, forged, after, cancelled, watches, holder, papers }) => {
    assert.deepEqual([before, forged, after, cancelled], [await sorus.owner(ana), null, await sorus.owner(joao), null]); assert.equal(await holder(papers, 2), null)
    assert.equal((await sorus.badge(watches.collection, 1)).state, 'revoked'); await assert.rejects(sorus.give(joaoSigner, watches.collection, 1, ana).check(), /revoked/)
  },
}

test('every page is on the list and has a check, and the links lead somewhere', () => {
  const list = text('README.md'); assert.deepEqual(Object.keys(checks).sort(), pages.map(f => f.slice(0, 2)))
  for (const f of pages) assert.ok(list.includes(`(${f})`) || list.includes(`"${f}"`), f)
  for (const f of ['README.md', ...pages]) for (const [, to] of text(f).matchAll(/(?:\]\(|src="|href=")([^)"#]+)/g)) if (!/^https?:/.test(to)) assert.ok(existsSync(here(to)), `${f}: ${to}`)
  for (const n of list.match(/import \{ (.*) \} from 'ckb-sorus'/)[1].split(', ')) assert.ok(pkg[n], n)
})
for (const f of pages) if (!process.env.ONLY || f.startsWith(process.env.ONLY)) test(f, async () => {
  const code = blocksOf(text(f)).filter(b => !b.kind).map(b => b.code).join('\n'), own = names(code), given = { ccc, ...pkg, sorus, signer, art, ana, joao, anaSigner, person, signWithPasskey, ...inPage, console: { log() {} } }
  const use = Object.keys(given).filter(k => !own.includes(k)), run = new (Object.getPrototypeOf(async () => {}).constructor)(...use, `${code}\nreturn { ${own.join(', ')} }`)
  await checks[f.slice(0, 2)](await run(...use.map(k => given[k])))
})
