// node --test reader/reader.test.mjs
import test from 'node:test'
import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import * as S from '../shard/shard.mjs'
import { Tree } from '../shard/smt.mjs'
import { Reader } from './reader.mjs'
import { ask, check, rootOf } from './check.mjs'
import { ask as askAsAnApp } from '../sdk/index.mjs'
import { serve } from './serve.mjs'
import { Chain, ownerOf, TYPE } from './chain.mjs'

const { hex } = S, r32 = () => new Uint8Array(randomBytes(32)), file = () => join(mkdtempSync(join(tmpdir(), 'reader-')), 'steps.jsonl'), copy = x => JSON.parse(JSON.stringify(x))
const grown = (n, people) => { const c = new Chain(people); while (c.steps.length < n) c.random(); return c }
/** Everything the reader says is what the chain's own state says, and proves itself. */
function agrees(r, c) {
  const root = hex(c.state.tree.root()), all = [...c.state.badges.values()]
  for (const p of c.people) {
    const o = hex(ownerOf(p)), got = []; let after = 0
    do { const a = r.owner(o, after); check(copy(a), root); got.push(...a.stickers); after = a.next } while (after !== null)
    assert.deepEqual(got.map(b => [b.id, b.number, b.seq, !!b.sale].join()).sort(), all.filter(b => !b.end && hex(b.owner) === o).map(b => [hex(b.id), b.number, b.seq, !!b.sale].join()).sort())
  }
  for (const b of all) { const a = r.sticker(hex(b.id), b.number); check(copy(a), root); assert.equal(a.stickers[0].state === 'live', !b.end); assert.equal(a.history.length, new Set(a.history.map(h => h.tx)).size) }
  assert.equal(r.about().stickers, all.length)
}

test('a random history is read whole, and every answer proves itself', async () => {
  const c = grown(600), r = new Reader(c, TYPE); assert.equal(await r.sync(), true); agrees(r, c); assert.equal(await r.sync(), false)
  for (let i = 0; i < 30; i++) c.random(); await r.sync(); agrees(r, c)
  assert.ok(c.state.badges.size > 200)
})
test('what the chain undid is undone, near and far', async () => {
  const c = grown(500), f = file(), r = new Reader(c, TYPE, f); await r.sync()
  for (const [back, more] of [[1, 1], [5, 9], [40, 3], [3, 0], [300, 20]]) {
    c.undo(back); for (let i = 0; i < more; i++) c.random(); await r.sync(); agrees(r, c)
    const again = new Reader(c, TYPE, f).open(); assert.equal(again.steps.length, c.steps.length); agrees(again, c)
  }
})
test('a restart asks only for what is new, and a file that is not right is read again', async () => {
  const c = grown(400), f = file(); await new Reader(c, TYPE, f).sync()
  c.asked = 0; for (let i = 0; i < 5; i++) c.random(); let r = new Reader(c, TYPE, f).open(); await r.sync(); agrees(r, c); assert.ok(c.asked <= 10, String(c.asked))
  const good = readFileSync(f, 'utf8'), lines = good.split('\n')
  const owner = l => { const x = JSON.parse(l); x.actor = hex(r32()); return JSON.stringify(x) }
  const create = lines.findIndex((l, i) => i > 1 && JSON.parse(l).payload.startsWith('0x010001'))
  for (const bad of [good.slice(0, -40), lines.slice(0, -2).concat(lines.at(-2).replace(/"data":"0x03../, '"data":"0x0300'), '').join('\n'), ['0x' + '00'.repeat(32), ...lines.slice(1)].join('\n'), lines.with(create, owner(lines[create])).join('\n')]) {
    writeFileSync(f, bad); r = new Reader(c, TYPE, f).open(); assert.equal(r.steps.length, 0); await r.sync(); agrees(r, c); assert.equal(new Reader(c, TYPE, f).open().steps.length, c.steps.length)
  }
})
test('a node that leaves a transaction out, or gives another root, is not believed', async () => {
  const c = grown(50), r = new Reader(c, TYPE), all = c.ask.bind(c)
  c.ask = async (m, p) => { const x = await all(m, p); if (m === 'get_transactions') x.objects.splice(20, 1); return x }
  await assert.rejects(r.sync(), /missing/); assert.equal(r.steps.length, 0)
  c.ask = all; const t = c.steps[30].tx, d = t.outputs_data[0]; c.known = null; c.steps.at(-1).tx.outputs_data[0] = S.cellData(r32(), 0); await assert.rejects(new Reader(c, TYPE).sync(), /not the one on chain/); assert.ok(d)
})
test('an answer with anything changed in it is refused', async () => {
  const c = grown(300, 3), r = new Reader(c, TYPE); await r.sync(); const root = r.about().at.root, a = r.owner(hex(ownerOf(0)))
  assert.ok(a.stickers.length > 5 && a.collections.length); check(copy(a), root); let tried = 0
  const turn = v => (typeof v === 'boolean' ? !v : typeof v === 'number' ? v + 1 : /^0x/.test(v) ? v.slice(0, -1) + (v.endsWith('0') ? '1' : '0') : /^\d+$/.test(v) ? String(BigInt(v) + 1n) : null)
  const walk = (at, path) => { for (const k of Object.keys(at)) { const v = at[k]; if (v && typeof v === 'object') { walk(v, [...path, k]); continue } if (v === null || k === 'issuedIn' || path[0] === 'at' || (!path.length && ['total', 'next'].includes(k))) continue
    const w = turn(v); if (w === null) continue; const lie = copy(a); let x = lie; for (const p of path) x = x[p]; x[k] = w; tried++; assert.throws(() => check(lie, root), undefined, [...path, k].join('.')) } }
  walk(a, []); assert.ok(tried > 100, String(tried))
  const gone = copy(a); gone.stickers[0].state = 'burned'; assert.throws(() => check(gone, root)); assert.throws(() => check(copy(a), hex(r32())))
  const twice = copy(a); twice.stickers.push(twice.stickers[0]); assert.throws(() => check(twice, root)); const less = copy(a); less.stickers.pop(); assert.throws(() => check(less, root))
})
test('the proof of many keys leads to the root, present or absent, and only as a tree makes it', () => {
  let t = new Tree(); const has = []
  for (let i = 0; i < 300; i++) { const k = r32(), v = r32(); t = t.set(k, v); has.push([k, v]) }
  for (let i = 0; i < 200; i++) {
    const n = Math.floor(Math.random() * 6), ls = [...new Set(Array.from({ length: n }, () => has[Math.floor(Math.random() * 300)])), ...Array.from({ length: 1 + (i % 3) }, () => [r32(), new Uint8Array(32)])], p = t.proof(ls.map(l => l[0]))
    assert.equal(hex(rootOf(p, ls)), hex(t.root())); const at = Math.floor(Math.random() * p.length), bad = p.slice(); bad[at] ^= 1 << (i % 8); let got = null; try { got = hex(rootOf(bad, ls)) } catch {} assert.notEqual(got, hex(t.root()))
  }
  // a sibling said to be a run longer than the way up to it: no tree has one
  const [k, v] = has[0], run = z => S.bytes([0x51, z, ...new Uint8Array(64)]); assert.throws(() => rootOf(Uint8Array.from([0x4c, 0x4f, 10, ...run(11), 0x4f, 245]), [[k, v]])); rootOf(Uint8Array.from([0x4c, 0x4f, 10, ...run(10), 0x4f, 245]), [[k, v]])
})
test('over HTTP, and an app that asks several: one hides, one lies, one is behind', async () => {
  const c = grown(700, 2), r = new Reader(c, TYPE), old = new Reader(c, TYPE); await old.sync(); c.random(); await r.sync()
  const up = x => new Promise(k => { const s = serve(x).listen(0, '127.0.0.1', () => k(s)) }), a = await up(r), b = await up(old), at = s => 'http://127.0.0.1:' + s.address().port, me = hex(ownerOf(0)), live = async () => r.about().at.root
  try {
    const whole = r.owner(me).total; assert.ok(whole > 100, 'more than a page')
    const get = async u => { const x = await (await fetch(u.replace(/^(hides|lies|down)/, at(a)))).json(); if (u.startsWith('down')) throw new Error('down'); if (u.startsWith('lies')) x.stickers[0].number++
      if (u.startsWith('hides')) { const few = x.stickers.slice(1); x.stickers = few; x.collections = []; x.proof = few.length ? hex(r.view.tree.proof(few.map(q => S.badgeKey(S.bytes(q.id), q.number)))) : '0x' } return x }
    const some = await ask(['hides'], me, live, get); assert.ok(some.stickers.length < whole, 'one reader can keep a sticker back')
    const all = await ask(['hides', 'lies', 'down', at(b), at(a)], me, live, get); assert.equal(all.stickers.length, whole); assert.deepEqual(all.readers.map(x => x.ok), [true, false, false, false, true]); assert.match(all.readers[3].why, /another moment/)
    await assert.rejects(ask(['lies', 'down'], me, live, get), /no reader/)
    // the package gives what a reader proved in the shapes its other calls give
    const app = await askAsAnApp([at(a)], me, live), known = new Set(app.collections.map(x => x.id)); assert.equal(app.badges.length, whole); assert.ok(app.badges.every(x => x.owner === me && x.state === 'live' && known.has(x.collection) && Number.isInteger(x.changes)))
    const id = [...r.view.events.keys()][0], code = async (p, o) => (await fetch(at(a) + p, o)).status
    for (const [p, want] of [['/v1/shard', 200], ['/v1/collections', 200], [`/v1/collection/${id}`, 200], [`/v1/sticker/${id}/1`, 200], [`/v1/proof/${id}/1`, 200], [`/v1/owner/${me}?after=99999`, 200], [`/v1/owner/${me}?after=-1`, 400], [`/v1/sticker/${id}/0`, 404], [`/v1/sticker/${id}/9999999999`, 404], [`/v1/sticker/${id}/1/x`, 404], ['/v1/owner/constructor', 404], ['/', 404], ['//', 404], ['/v1/owner', 404]]) assert.equal(await code(p), want, p)
    assert.equal(await code('/v1/shard', { method: 'POST' }), 405)
    const one = r.proof(id, 1), s = r.sticker(id, 1).stickers[0]; assert.ok(one.proof.length > 2 && s)
  } finally { a.close(); b.close(); a.closeAllConnections(); b.closeAllConnections() }
  const empty = serve(new Reader(c, TYPE)).listen(0, '127.0.0.1'); await new Promise(k => empty.once('listening', k)); assert.equal((await fetch(at(empty) + '/v1/shard')).status, 503); empty.close(); empty.closeAllConnections()
})
