// node --test gather.test.mjs   What the gatherer takes and refuses before any chain is involved,
// and its door. The trials on a node are in crowd.mjs.
import test from 'node:test'
import assert from 'node:assert/strict'
import { ccc } from '@ckb-ccc/core'
import { p256 } from '@noble/curves/nist.js'
import { sha256 } from '@noble/hashes/sha2.js'
import * as S from './shard.mjs'
import { signer } from './gather.mjs'
import { decode, View } from './read.mjs'
import { parse, serve } from './gather-server.mjs'

const { H, hex, bytes, ZERO, act } = S, B = s => Buffer.from(s), C = n => new Uint8Array(32).fill(n)
const k = new ccc.SignerCkbPrivateKey(new ccc.ClientPublicTestnet(), '0x' + '11'.repeat(32)), kh = bytes(ccc.hashCkb(k.publicKey)).slice(0, 20), KEY = S.keyOwner(kh, 0), byKey = async t => S.signed(0, 0, ccc.bytesConcat(kh, (await k.signMessage(t)).signature))
const sk = C(0x7a), pub = p256.getPublicKey(sk, false).slice(1), ph = H(pub).slice(0, 20), PASS = S.keyOwner(ph, 1)
const byPass = (t, { type = 'webauthn.get', flags = 5 } = {}) => { const ad = ccc.bytesConcat(sha256(B('x')), [flags], [0, 0, 0, 1]), cd = B(JSON.stringify({ type, challenge: B(t).toString('base64url'), origin: 'http://x' })); return S.signed(1, 0, ccc.bytesConcat(ph, S.u16(ad.length), ad, S.u16(cd.length), cd, pub, p256.sign(sha256(ccc.bytesConcat(ad, sha256(cd))), sk, { prehash: false }))) }

test('a signature is checked as the scripts check it', async () => {
  const a = await byKey('hello'), p = byPass('hello')
  assert.equal(hex(signer(a, 'hello')), hex(KEY)); assert.equal(hex(signer(p, 'hello')), hex(PASS))
  assert.equal(signer(a, 'hullo'), null); assert.equal(signer(p, 'hullo'), null); assert.equal(signer(byPass('hello', { type: 'webauthn.create' }), 'hello'), null); assert.equal(signer(byPass('hello', { flags: 4 }), 'hello'), null)
  for (const [x, from] of [[a, 9], [p, 9]]) for (let i = from; i < x.length; i++) { const y = x.slice(); y[i] ^= 1; const o = signer(y, 'hello'); assert.ok(o === null || (x === a && hex(o) !== hex(KEY)), 'byte ' + i) }
  assert.equal(signer(a.slice(0, -1), 'hello'), null)
})
test('the reader gives back what the builders wrote, for every action', () => {
  const v = new View(), me = C(1), run = (a, actor = me) => { const all = [a].flat(); for (const d of decode(hex(S.batch(all).fields), actor)) v.apply(d); for (const [k, val] of new Map(all.flatMap(x => x.changes).map(([k, w]) => [hex(k), w]))) assert.equal(hex(v.tree.get(bytes(k))), hex(val)) }
  const c = act.create(me, C(2), 50, { ...S.TERMS, royalty: 300, open: true, price: 7n }, B('{}')); run(c); let e = c.event; run(act.issue(e, [3, 4, 5, 6].map(n => ({ to: C(n), content: C(n + 10) })))); e = { ...e, issued: 4 }
  const b = n => v.badge(e.id, n), sale = S.fixed(C(9), 1n << 80n, { end: 5n, t0: 100, t1: 900, only: C(8), currency: C(7) })
  run(act.transfer(b(1), C(20)), C(3)); assert.equal(hex(b(1).owner), hex(C(20))); run(act.list(b(1), sale), C(20)); assert.deepEqual(b(1).sale, sale); run(act.fill(C(8), b(1), { event: e }), C(8)); assert.equal(hex(b(1).owner), hex(C(8))); assert.equal(b(1).sale, undefined)
  run(act.list(b(2), S.fixed(C(9), 5n)), C(4)); run(act.unlist(b(2)), C(4)); assert.equal(b(2).seq, 2); run(act.mint(C(30), e, ZERO, [], 1), C(30)); assert.equal(v.events.get(hex(e.id)).issued, 5)
  // two actions on one badge in the same transaction, then a swap, a burn and the exports
  const w = b(3); run([act.transfer(w, C(5)), act.transfer(S.moved(w, C(5)), C(5))], C(5)); assert.equal(b(3).seq, 2); run(act.transfer(b(4), C(5)), C(6)); run(act.swap(b(3), b(4)), C(5)); assert.equal(b(4).seq, 2); run(act.burn(b(3)), C(5)); assert.ok(b(3).burned); run(act.export(b(4), C(40)), C(5)); run(act.exportEvent({ ...e, issued: 5 }, C(40)))
  const old = { ...e, id: C(50), issued: 9 }, i = act.importEvent(old, C(60), 0, new Uint8Array(3)); run(i); run(act.handOver(i.event, C(1), C(70))); assert.equal(hex(v.events.get(hex(i.event.id)).issuer), hex(C(70))); run(act.importBadge({ ...i.event, issuer: C(70) }, { id: C(50), number: 2, content: C(1), seq: 5, owner: C(2), rules: S.rulesOf(e.terms) }, [], 0, new Uint8Array(3)))
})
test('the reader follows what an organizer may do to a badge, and to an event', () => {
  const v = new View(), run = (a, actor = C(1)) => { for (const d of decode(hex(S.batch([a]).fields), actor)) v.apply(d); for (const [k, val] of a.changes) assert.equal(hex(v.tree.get(bytes(k))), hex(val)) }
  const c = act.create(C(1), C(2), 9, { ...S.TERMS, revocable: true, recoverable: true, mutable: true }, B('{}'), C(3)); run(c); run(act.issue(c.event, [C(4), C(5)].map(to => ({ to, content: C(6) }))), C(3))
  let e = v.events.get(hex(c.event.id)); assert.equal(e.issued, 2); assert.equal(hex(e.issuer), hex(C(3))); const b = n => v.badge(e.id, n); assert.deepEqual(b(1).rules, { bound: false, revocable: true, recoverable: true, mutable: true, royalty: 0 })
  run(act.list(b(1), S.fixed(C(9), 5n)), C(4)); run(act.amend(b(1), C(7), C(8), e)); assert.deepEqual([hex(b(1).owner), hex(b(1).content), b(1).seq, b(1).sale], [hex(C(7)), hex(C(8)), 2, undefined])
  run(act.handOver(e, C(20), ZERO)); e = v.events.get(hex(e.id)); assert.equal(hex(e.organizer), hex(C(20))); run(act.exportEvent(e, C(40)), C(20)); e = v.events.get(hex(e.id)); run(act.revoke(b(2), e), C(20)); assert.ok(b(2).revoked)
  const p = act.create(C(1), C(3), 9, { ...S.TERMS, open: true }, B('{}')); run(p); run(act.mint(C(50), p.event, ZERO, [], 1), C(60)); assert.equal(hex(v.badge(p.event.id, 1).owner), hex(C(50)))
})
test('the door takes good shapes, answers bad ones one by one, and never throws', async () => {
  const good = { kind: 'transfer', lane: 0, id: hex(C(1)), number: 1, seq: 0, to: hex(C(2)), auth: '0x' + '00'.repeat(94) }, sale = { payTo: hex(C(1)), only: hex(ZERO), currency: hex(ZERO), start: '100', end: '100', t0: 0, t1: 0 }; parse(good); parse({ ...good, kind: 'list', sale }); parse({ ...good, kind: 'list', sale: { ...sale, end: '1', t1: 5 } })
  const bad = [null, 5, [], {}, { ...good, kind: 'mint' }, { ...good, kind: '__proto__' }, { ...good, lane: -1 }, { ...good, number: 1.5 }, { ...good, number: 2 ** 32 }, { ...good, seq: '0' }, { ...good, to: '0x12' }, { ...good, to: undefined }, { ...good, id: 'x'.repeat(66) }, { ...good, auth: '0x' + '0'.repeat(9999) }, { ...good, kind: 'list' }, ...[{ start: '0', end: '0' }, { start: '-1' }, { start: '1e3' }, { end: '101' }, { t1: 1 }, { payTo: hex(ZERO) }, { start: String(1n << 96n) }].map(x => ({ ...good, kind: 'list', sale: { ...sale, ...x } })), { ...good, kind: 'swap' }]
  for (const b of bad) assert.throws(() => parse(b), Error, JSON.stringify(b))
  const got = [], g = { tickets: new Map(), report: () => ({ waiting: got.length }), submit: i => { got.push(i); const t = { id: 't' + got.length, state: 'waiting' }; g.tickets.set(t.id, t); return t } }, s = await serve(g, 0), at = 'http://127.0.0.1:' + s.address().port, post = (x, raw) => fetch(at + '/intents', { method: 'POST', body: raw ? x : JSON.stringify(x) })
  try {
    const r = await (await post([good, ...bad, good])).json(); assert.equal(r.length, bad.length + 2); assert.deepEqual([r[0].state, r.at(-1).state], ['waiting', 'waiting']); assert.ok(r.slice(1, -1).every(x => x.state === 'refused' && x.why)); assert.equal(got.length, 2)
    assert.equal((await (await fetch(at + '/tickets/t1')).json()).state, 'waiting'); assert.equal((await fetch(at + '/tickets/none')).status, 404); assert.equal((await post('{', true)).status, 400); assert.equal((await fetch(at + '/nowhere')).status, 404)
    assert.equal(await post('x'.repeat(2_100_000), true).then(r => r.status, () => 413), 413); g.report = () => ({ waiting: 20000 }); assert.equal((await post(good)).status, 503)
  } finally { s.close() }
})
