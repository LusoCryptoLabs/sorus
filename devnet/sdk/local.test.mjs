// Every call of the package on a throwaway local node, each with something it must refuse.
//   offckb node   (in another shell)      node --test sdk/local.test.mjs
import test from 'node:test'
import assert from 'node:assert/strict'
import { ccc } from '@ckb-ccc/core'
import { p256 } from '@noble/curves/nist.js'
import { sha256 } from '@noble/hashes/sha2.js'
import { local } from '../shard/local.mjs'
import { Gatherer, Sorus, SorusError, passkeyOwner, keyOwner, verify, ask, whoSigned, raw } from './index.mjs'

const { client, people, deps, shard } = await local(), [, org, ana, joao, relay, maria, rui] = people, type = await shard(), sorus = new Sorus({ client, shard: type, deps }), other = c => new Sorus({ client: c ?? client, shard: type, deps })
const at = async s => (await s.getRecommendedAddressObj()).toString(), mine = async s => sorus.owner(await at(s)), CKB = 100000000n
const passkey = () => { const secret = p256.utils.randomSecretKey(), publicKey = ccc.hexFrom(p256.getPublicKey(secret, false).slice(1)); return { publicKey, sign: text => { const te = new TextEncoder(), ad = ccc.bytesConcat(sha256(te.encode('example.com')), [5, 0, 0, 0, 1]), cd = te.encode(JSON.stringify({ type: 'webauthn.get', challenge: Buffer.from(text).toString('base64url'), origin: 'https://example.com' })); return { publicKey, message: ccc.hexFrom(ccc.bytesConcat(ad, cd)), signature: ccc.hexFrom(p256.sign(sha256(ccc.bytesConcat(ad, sha256(cd))), secret, { prehash: false })) } } } }
let id

test('nothing is sent before send()', async () => {
  const c = await sorus.create(org, { name: 'Meetup', max: 40 }).check(); assert.ok(c.cycles > 0n); assert.equal((await sorus.collections()).length, 0)
})
test('a collection, badges for people, and who may issue', async () => {
  const c = await sorus.create(org, { name: 'Meetup', max: 40, royalty: 500, about: { place: 'Porto' }, issue: [await at(ana), await at(joao)] }).send(); id = c.collection; assert.deepEqual(c.numbers, [1, 2])
  assert.deepEqual((({ name, issued, max, about }) => ({ name, issued, max, place: about.place }))(await sorus.collection(id)), { name: 'Meetup', issued: 2, max: 40, place: 'Porto' })
  assert.equal((await sorus.badgesOf(await at(ana))).length, 1)
  await assert.rejects(sorus.issue(ana, id, await at(ana)).build(), /only the organizer/); await assert.rejects(sorus.create(org, { name: 'Meetup', max: 1 }).build(), /already have/)
  await assert.rejects(sorus.issue(org, id, Array(33).fill(await at(ana))).build(), /32/)
})
test('a give, and a stranger who cannot', async () => {
  await assert.rejects(sorus.give(joao, id, 1, await at(joao)).build(), /does not own/)
  await sorus.give(ana, id, 1, await at(joao)).send(); assert.equal((await sorus.badge(id, 1)).owner, await mine(joao))
})
test('the scripts refuse what the package would not build', async () => {
  const r = await sorus.live.load(), b = r.view.badge(raw.bytes(id), 1), d = sorus.give(joao, id, 1, await at(ana)); d.signer = ana; d.make = async () => ({ acts: [raw.act.transfer(b, raw.bytes(await mine(ana)))] })
  await assert.rejects(d.check(), /error code 21 /)
})
test('a sale: listed, bought with its royalty, and the limits a buyer sets', async () => {
  await sorus.sell(joao, id, 1, { price: '200' }).send(); assert.equal((await sorus.badge(id, 1)).sale.price, '200')
  await assert.rejects(sorus.buy(ana, id, 1, { most: '250' }).build(), /costs 251/)
  const before = await joao.getBalance(), x = await sorus.buy(ana, id, 1, { most: '251' }).send(); assert.equal((await sorus.badge(id, 1)).owner, await mine(ana)); assert.equal(await joao.getBalance() - before, 190n * CKB); assert.deepEqual([x.price, x.cost], ['200', '251'])
  await assert.rejects(sorus.buy(joao, id, 1).build(), /not for sale/)
  await sorus.sell(ana, id, 1, { price: '100', only: await at(joao) }).send(); await assert.rejects(sorus.buy(relay, id, 1).build(), /another buyer/); await sorus.unlist(ana, id, 1).send(); assert.equal((await sorus.badge(id, 1)).sale, null)
})
test('an owner with no CKB: a passkey and a plain key sign, somebody else sends', async () => {
  const k = passkey(), other = passkey(), plain = new ccc.SignerCkbPrivateKey(client, ccc.hexFrom(crypto.getRandomValues(new Uint8Array(32)))), pub = plain.publicKey
  await sorus.issue(org, id, [passkeyOwner(k.publicKey), keyOwner(pub)]).send()
  const t = await sorus.text('give', id, 3, { to: await at(ana) }); assert.match(t.text, /action: transfer\nnumber: 3/)
  await assert.rejects(sorus.carry(relay, t, other.sign(t.text)).build(), /does not own/)
  await assert.rejects(sorus.carry(relay, { ...t, to: await mine(relay) }, k.sign(t.text)).check(), /error code 43 /) // the carrier changed who receives it
  await sorus.carry(relay, t, k.sign(t.text)).send(); assert.equal((await sorus.badge(id, 3)).owner, await mine(ana))
  const early = await sorus.text('burn', id, 4), bare = new Sorus({ client, shard: type, deps: deps.filter((_, i) => i !== 2) }) // no ckb-auth: the node answers with a refusal, not a lost connection
  await assert.rejects(bare.carry(relay, early, { publicKey: pub, signature: (await plain.signMessage(early.text)).signature }).send(), { code: 'script', script: 36 })
  const u = await sorus.text('burn', id, 4), { signature } = await plain.signMessage(u.text)
  await sorus.carry(relay, u, { publicKey: pub, signature }).send(); assert.equal((await sorus.badge(id, 4)).state, 'burned'); await assert.rejects(sorus.text('burn', id, 4), /burned/)
})
test('a picture kept on chain, and read back', async () => {
  const data = crypto.getRandomValues(new Uint8Array(40000)), r = await sorus.issue(org, id, await at(ana), { picture: { type: 'image/webp', data } }).send()
  assert.deepEqual(await sorus.picture(id, r.numbers[0]), { type: 'image/webp', data }); assert.equal(await sorus.picture(id, 1), null)
})
test('many signed texts in one transaction, as many as fit', async () => {
  const keys = Array.from({ length: 2 }, () => new ccc.SignerCkbPrivateKey(client, ccc.hexFrom(crypto.getRandomValues(new Uint8Array(32))))), pass = Array.from({ length: 31 }, passkey), to = await at(maria)
  const { collection: c } = await sorus.create(org, { name: 'Lists', max: 33, issue: pass.map(k => passkeyOwner(k.publicKey)) }).send(); await sorus.issue(org, c, keys.map(k => keyOwner(k.publicKey))).send()
  const texts = await Promise.all(Array.from({ length: 33 }, (_, i) => sorus.text('give', c, i + 1, { to }))), signed = await Promise.all(texts.map(async (t, i) => (i < 31 ? pass[i].sign(t.text) : { publicKey: keys[i - 31].publicKey, signature: (await keys[i - 31].signMessage(t.text)).signature })))
  for (const [x, y] of [[texts, signed], [texts.slice(1), signed.slice(2)], [[texts[0], texts[0]], [signed[0], signed[0]]], [[], []]]) assert.throws(() => sorus.carry(relay, x, y), { code: 'input' })
  await assert.rejects(sorus.carry(relay, texts.slice(0, 2), [signed[0], signed[2]]).build(), /does not own badge 2/)
  const x = await sorus.carry(relay, texts.slice(0, 32), signed.slice(0, 32)).send(); assert.ok(x.fee > 80000n && x.fee < 200000n, 'the fee is for the work of the signatures: ' + x.fee)
  assert.deepEqual((await sorus.badgesOf(to)).filter(b => b.collection === c).map(b => b.number).sort((a, b) => a - b), Array.from({ length: 32 }, (_, i) => i + 1))
})
test('a passkey sells, and a server buys for another', async () => {
  const k = passkey(), other_ = passkey(), o = passkeyOwner(other_.publicKey), payTo = await at(ana), c = (await sorus.create(org, { name: 'Phones', max: 2, royalty: 500, issue: passkeyOwner(k.publicKey) }).send()).collection
  for (const x of [{ payTo }, { price: '0', payTo }, { price: '200' }, { price: '200', payTo, currency: 'GOLD' }, { price: '200', payTo, seconds: -1 }]) await assert.rejects(sorus.text('sell', c, 1, x), { code: 'input' }); await assert.rejects(sorus.text('swap', c, 1), { code: 'input' })
  const t = JSON.parse(JSON.stringify(await sorus.text('sell', c, 1, { price: '200', payTo }))); assert.match(t.text, /action: list[^]*price: 20000000000\n/)
  await assert.rejects(sorus.carry(relay, { ...t, price: '100' }, k.sign(t.text)).check(), /error code 43 /); await sorus.carry(relay, t, k.sign(t.text)).send(); assert.equal((await sorus.badge(c, 1)).sale.price, '200')
  const u = await sorus.text('unlist', c, 1); await sorus.carry(relay, u, k.sign(u.text)).send(); assert.equal((await sorus.badge(c, 1)).sale, null)
  const v = await sorus.text('sell', c, 1, { price: '200', payTo, only: o }); await sorus.carry(relay, v, k.sign(v.text)).send(); await assert.rejects(sorus.buy(relay, c, 1).build(), { code: 'not-for-sale' })
  const before = await ana.getBalance(); await sorus.buy(relay, c, 1, { most: '251', to: o }).send(); assert.equal((await sorus.badge(c, 1)).owner, o); assert.equal(await ana.getBalance() - before, 190n * CKB)
})
test('a mistake and a failure both have a code, and say which badge', async () => {
  const a = await at(ana), gone = new Sorus({ client: new ccc.ClientPublicTestnet({ url: 'http://127.0.0.1:9', fallbacks: [] }), shard: type, deps }), else_ = new Sorus({ client, shard: { ...type, args: '0x' + '11'.repeat(64) }, deps })
  for (const f of [s => s.collections(), s => s.badge(id, 1), s => s.root(), s => s.proof(id, 1), s => s.history(id, 1), s => s.text('burn', id, 1)]) { await assert.rejects(f(gone), e => e instanceof SorusError && e.code === 'node'); await assert.rejects(f(else_), e => e instanceof SorusError && e.code === 'not-found') }
  const key = '0x' + '77'.repeat(32); for (const s of [undefined, key]) assert.throws(() => sorus.burn(s, id, 1), e => e.code === 'input' && !e.message.includes('7777'))
  for (const n of [0, '1', 1.5, undefined]) await assert.rejects(sorus.badge(id, n), { code: 'input' }); await assert.rejects(sorus.burn(ana, id, 999).build(), /no badge 999/)
  for (const data of [new Blob(['x']), 'aGVsbG8=', undefined, new Uint8Array()]) await assert.rejects(sorus.issue(org, id, a, { picture: { type: 'image/png', data } }).build(), { code: 'input' })
  await assert.rejects(sorus.issue(org, id, [a, 'nobody']).build(), e => e.code === 'input' && /number 2 of the list/.test(e.message)); await assert.rejects(sorus.burn(ana, id, 4).build(), /badge 4 is burned/)
  for (const x of [{}, { issuer: null }, { to: await at(org) }]) await assert.rejects(sorus.handOver(org, id, x).build(), { code: 'input' })
  const says = (why, s = org) => Object.create(s, { sendTransaction: { value: async () => { throw new Error(why) } }, signTransaction: { value: async () => { throw new Error(why) } } })
  await assert.rejects(sorus.issue(says('User rejected the request'), id, a).send(), { code: 'signer' }); await assert.rejects(sorus.issue(says('User rejected the request'), id, a).check(), { code: 'signer' })
  for (const f of [() => sorus.sell(ana, id, 1, { price: 5, currency: 'GOLD' }), () => sorus.issue(org, id, a, { onces: true }), () => sorus.issue(org, id, a, { once: 1 }), () => sorus.buy(ana, id, 1, { max: 5 }), () => sorus.handOver(org, id, { isuer: a }), () => sorus.burn(ana, id, 1).send({ timeuot: 5 })]) assert.throws(f, { code: 'input' })
  await assert.rejects(ask([], a, () => sorus.root()), { code: 'input' }); await assert.rejects(ask(['http://127.0.0.1:9'], await mine(ana), () => sorus.root()), e => e.code === 'node' && e.readers.length === 1)
})
test('who is in front of you: a text of yours, signed by a key or a passkey', async () => {
  const text = 'Door of Concert, caf\u00e9, 8f3a', k = passkey(), a = k.sign(text), plain = new ccc.SignerCkbPrivateKey(client, ccc.hexFrom(crypto.getRandomValues(new Uint8Array(32)))), b = { publicKey: plain.publicKey, signature: (await plain.signMessage(text)).signature }
  assert.equal(whoSigned(text, a, { host: 'example.com' }), passkeyOwner(k.publicKey)); assert.equal(whoSigned(text, a), passkeyOwner(k.publicKey)); assert.equal(whoSigned(text, b), keyOwner(plain.publicKey))
  assert.equal(whoSigned(text, a, { host: 'other.com' }), null); assert.equal(whoSigned(text, { ...a, publicKey: passkey().publicKey }), null); assert.equal(whoSigned(text, { ...b, publicKey: org.publicKey }), null); for (const s of [a, b]) assert.equal(whoSigned(text + '1', s), null); assert.equal(whoSigned(text, {}), null); assert.equal(whoSigned(text, undefined), null)
})
test('what happened to a badge', async () => {
  const c = (await sorus.create(org, { name: 'Past', max: 1, issue: await at(ana) }).send()).collection, sent = [(await sorus.sell(ana, c, 1, { price: 70 }).send()).hash, (await sorus.unlist(ana, c, 1).send()).hash, (await sorus.give(ana, c, 1, await at(joao)).send()).hash]
  const h = await sorus.history(c, 1); assert.deepEqual(h.map(x => x.action), ['issue', 'sell', 'unlist', 'give']); assert.deepEqual(h.slice(1).map(x => x.hash), sent)
})
test('a badge that stays with its owner', async () => {
  const c = await sorus.create(org, { name: 'Member', max: 5, bound: true, issue: [await at(ana)] }).send(); await assert.rejects(sorus.give(ana, c.collection, 1, await at(joao)).build(), /does not change hands/)
  await sorus.burn(ana, c.collection, 1).send(); assert.equal((await sorus.badge(c.collection, 1)).state, 'burned')
})
test('a proof says which badge, whose, and in what state', async () => {
  const p = JSON.parse(JSON.stringify(await sorus.proof(id, 1))), root = await sorus.root(), v = verify(p, root); assert.equal(p.root, root)
  assert.deepEqual([v.badge.number, v.badge.owner, v.badge.state, v.collection.name, v.collection.organizer], [1, await mine(ana), 'live', 'Meetup', await mine(org)])
  for (const b of [{ owner: await mine(joao) }, { number: 2 }, { seq: 0 }, { state: 'burned' }, { content: '0x' + '11'.repeat(32) }]) assert.equal(verify({ ...p, badge: { ...p.badge, ...b } }, root), null)
  assert.equal(verify({ ...p, collection: { ...p.collection, organizer: await mine(joao) } }, root), null); assert.equal(verify(p, '0x' + '11'.repeat(32)), null); assert.throws(() => verify(p), /root/)
  const x = verify(await sorus.proof(id, 4), root).badge; assert.equal(x.state, 'burned'); assert.equal(x.owner, undefined)
})
test('the powers of an organizer: cancel, recover, change, and only when they were kept', async () => {
  const a = await at(ana), j = await at(joao), c = await sorus.create(org, { name: 'Powers', max: 9, revocable: true, recoverable: true, mutable: true, issue: [a, a, a, a] }).send(), k = c.collection
  await assert.rejects(sorus.revoke(org, id, 1).build(), e => e instanceof SorusError && e.code === 'not-allowed' && /not made revocable/.test(e.message)); await assert.rejects(sorus.revoke(ana, k, 1).build(), { code: 'not-allowed' })
  const old = await sorus.proof(k, 1); await sorus.revoke(org, k, [1, 2]).send(); assert.deepEqual((await sorus.badgesIn(k)).map(b => b.state), ['revoked', 'revoked', 'live', 'live'])
  const root = await sorus.root(); assert.equal(verify(old, root), null); assert.equal(verify(await sorus.proof(k, 1), root).badge.state, 'revoked'); await assert.rejects(sorus.give(ana, k, 1, j).build(), { code: 'not-live' })
  await sorus.recover(org, k, 3, j).send(); assert.equal((await sorus.badge(k, 3)).owner, await mine(joao))
  const pic = { type: 'image/png', data: new Uint8Array(900).fill(3) }; await sorus.change(org, k, [3, 4], { picture: pic }).send(); assert.deepEqual(await sorus.picture(k, 4), pic); assert.equal((await sorus.badge(k, 4)).owner, await mine(ana))
  await sorus.recover(org, k, 4, j).send(); assert.deepEqual(await sorus.picture(k, 4), pic) // moving it keeps the picture
  const level = n => '0x' + String(n).repeat(64); await sorus.change(org, k, [{ number: 3, content: level(5) }, { number: 4, content: level(6) }]).send(); assert.deepEqual([(await sorus.badge(k, 3)).content, (await sorus.badge(k, 4)).content], [level(5), level(6)])
})
test('an issuer beside the organizer, and a collection handed over', async () => {
  const j = await at(joao), c = (await sorus.create(org, { name: 'Shop', max: 9 }).send()).collection
  await sorus.handOver(org, c, { issuer: await at(maria) }).send(); assert.equal((await sorus.collection(c)).issuer, await mine(maria)); await sorus.issue(maria, c, j).send(); await sorus.issue(org, c, j).send(); await assert.rejects(sorus.issue(rui, c, j).build(), { code: 'not-allowed' })
  await sorus.handOver(org, c, { to: await at(rui), issuer: null }).send(); await sorus.issue(rui, c, j).send(); await assert.rejects(sorus.issue(org, c, j).build(), { code: 'not-allowed' }); await assert.rejects(sorus.issue(maria, c, j).build(), { code: 'not-allowed' }); assert.equal((await sorus.collection(c)).issued, 3)
})
test('each person their own picture, and a wallet whose newest cell is small', async () => {
  const small = new ccc.SignerCkbPrivateKey(client, ccc.hexFrom(crypto.getRandomValues(new Uint8Array(32)))), { script } = await small.getRecommendedAddressObj()
  for (const n of [300, 61]) { const tx = ccc.Transaction.from({ outputs: [{ lock: script, capacity: ccc.fixedPointFrom(n) }] }); await tx.completeInputsByCapacity(relay); await tx.completeFeeBy(relay, 1000n); await client.waitTransaction(await relay.sendTransaction(tx), 0, 120000) }
  const pic = n => ({ type: 'image/webp', data: new Uint8Array(8000).fill(n) }), c = await sorus.create(small, { name: 'Two pictures', max: 5, issue: [{ to: await at(ana), picture: pic(1) }, { to: await at(joao), picture: pic(2) }, await at(ana)] }).send()
  assert.deepEqual(await sorus.picture(c.collection, 1), pic(1)); assert.deepEqual(await sorus.picture(c.collection, 2), pic(2)); assert.equal(await sorus.picture(c.collection, 3), null)
  assert.throws(() => sorus.change(small, c.collection, 1, {}), { code: 'input' }); await assert.rejects(sorus.issue(small, c.collection, await at(ana), { picture: { type: 'text/html', data: new Uint8Array(5) } }).build(), { code: 'input' })
  await assert.rejects(sorus.issue(small, c.collection, await at(ana), { picture: { type: 'image/png', data: new Uint8Array(490000) } }).build(), { code: 'input' })
})
test('what would be wrong for ever is refused before anything is signed', async () => {
  const ok = { name: 'Fine', max: 3 }; sorus.create(org, ok)
  for (const x of [{ max: 1.5 }, { max: -1 }, { max: 0 }, { max: 5e9 }, { max: undefined }, { royalty: 0.05 }, { royalty: '5%' }, { royalty: 6000 }, { royalty: 5, bound: true }, { revokable: true }, { bound: 'yes' }, { about: { name: 'Other' } }, { name: '   ' }, { name: 'Fine ' }, { name: 'Fi\u200bne' }, { name: '\u202eenif' }, { name: 'x'.repeat(81) }]) assert.throws(() => sorus.create(org, { ...ok, ...x }), { code: 'input' }, JSON.stringify(x))
  assert.throws(() => sorus.sell(ana, id, 1, { price: '10 EUR' }), { code: 'input' })
  for (const x of [undefined, 'Fine', '0x12']) { await assert.rejects(sorus.collection(x), { code: 'input' }); await assert.rejects(sorus.issue(org, x, []).check(), { code: 'input' }) }
})
test('a raw action: two owners swap, one signs a text and the other the transaction', async () => {
  const plain = new ccc.SignerCkbPrivateKey(client, ccc.hexFrom(crypto.getRandomValues(new Uint8Array(32)))), pub = ccc.bytesFrom(plain.publicKey), c = (await sorus.create(org, { name: 'Swap', max: 2, issue: [await at(ana), keyOwner(pub)] }).send()).collection
  await sorus.act(ana, async (state, me) => {
    const a = state.badge(c, 1), b = state.badge(c, 2), until = state.time + 3600, text = raw.text(sorus.live.id, 'swap', b, raw.lines.swap(a), until), { signature } = await plain.signMessage(text)
    return { acts: [raw.act.swap(a, b, raw.ACTOR, raw.signed(0, until, ccc.bytesConcat(raw.bytes(ccc.hashCkb(pub)).slice(0, 20), signature)))], timed: true }
  }).send(); assert.equal((await sorus.badge(c, 1)).owner, keyOwner(pub)); assert.equal((await sorus.badge(c, 2)).owner, await mine(ana))
})
test('a swap in one call: a passkey signs and a wallet gives the other badge, or both sign and somebody else pays', async () => {
  const k = passkey(), l = passkey(), c = (await sorus.create(org, { name: 'Swaps', max: 9, issue: [await at(ana), passkeyOwner(k.publicKey), passkeyOwner(l.publicKey), await at(joao)] }).send()).collection, own = async n => (await sorus.badge(c, n)).owner
  const t = await sorus.text('swap', c, 2, { for: { number: 1 } }), signed = k.sign(t.text); assert.match(t.text, /action: swap\nnumber: 2\nseq: 0\nfor number: 1\nfor seq: 0/)
  await assert.rejects(sorus.swap(joao, t, signed).build(), { code: 'not-owner' }); await assert.rejects(sorus.swap(ana, t, l.sign(t.text)).build(), { code: 'not-owner' }); assert.throws(() => sorus.carry(ana, t, signed), { code: 'input' })
  await assert.rejects(sorus.swap(joao, { ...t, for: { ...t.for, number: 4 } }, signed).check(), /error code 43 /) // another badge than the one the text says
  await assert.rejects(sorus.text('swap', c, 1, { for: { number: 2 } }), /at an address/); await assert.rejects(sorus.text('swap', c, 2, { for: { number: 2 } }), { code: 'input' }); await assert.rejects(sorus.text('swap', c, 2), { code: 'input' }); await assert.rejects(sorus.text('swap', c, 2, { for: { number: 9 } }), { code: 'not-found' })
  await sorus.swap(ana, t, signed).send(); assert.deepEqual([await own(1), await own(2)], [passkeyOwner(k.publicKey), await mine(ana)]); await assert.rejects(sorus.swap(ana, t, signed).build(), /does not own|changed since/)
  const x = await sorus.text('swap', c, 1, { for: { number: 3 }, seconds: 0 }), y = await sorus.text('swap', c, 3, { for: { number: 1 } }), z = await sorus.text('swap', c, 3, { for: { number: 4 } }); assert.match(x.text, /send before: no limit/)
  assert.throws(() => sorus.swap(relay, [x, z], [k.sign(x.text), l.sign(z.text)]), { code: 'input' }); assert.throws(() => sorus.swap(relay, [x], []), { code: 'input' })
  await sorus.swap(relay, [x, y], [k.sign(x.text), l.sign(y.text)]).send(); assert.deepEqual([await own(1), await own(3)], [passkeyOwner(l.publicKey), passkeyOwner(k.publicKey)])
  await assert.rejects(sorus.swap(joao, z, l.sign(z.text)).build(), { code: 'not-owner' }); const old = await sorus.text('swap', c, 1, { for: { number: 4 } }); await sorus.give(joao, c, 4, await at(maria)).send(); await assert.rejects(sorus.swap(maria, old, l.sign(old.text)).build(), { code: 'not-live' })
  const b = (await sorus.create(org, { name: 'Stay', max: 2, bound: true, issue: [passkeyOwner(k.publicKey), await at(ana)] }).send()).collection; await assert.rejects(sorus.text('swap', b, 1, { for: { number: 2 } }), { code: 'bound' }); await assert.rejects(sorus.text('swap', c, 1, { for: { collection: b, number: 2 } }), { code: 'bound' })
})
test('a text with no time limit, and one for another shard', async () => {
  const k = passkey(), c = (await sorus.create(org, { name: 'No limit', max: 1, issue: passkeyOwner(k.publicKey) }).send()).collection, t = await sorus.text('burn', c, 1, { seconds: 0 }); assert.equal(t.until, 0)
  assert.throws(() => sorus.carry(relay, { ...t, shard: '0x' + '11'.repeat(32) }, k.sign(t.text)), { code: 'input' }); await sorus.carry(relay, t, k.sign(t.text)).send(); assert.equal((await sorus.badge(c, 1)).state, 'burned')
})
test('five people at the same moment, each with a wallet of their own', async () => {
  const r = await Promise.all([org, ana, joao, maria, rui].map((s, i) => other().create(s, { name: 'Crowd ' + i, max: 1 }).send())); assert.equal(new Set(r.map(x => x.hash)).size, 5); assert.equal((await sorus.collections()).filter(c => c.name.startsWith('Crowd')).length, 5)
})
test('one server asked for six things at once', async () => {
  const c = (await sorus.create(org, { name: 'Server', max: 9 }).send()).collection, r = await Promise.all(Array.from({ length: 6 }, async () => sorus.issue(org, c, await at(ana)).send())); assert.deepEqual(r.flatMap(x => x.numbers), [1, 2, 3, 4, 5, 6])
})
test('a connection that fails after the node took it does not issue twice', async () => {
  const c = (await sorus.create(org, { name: 'Once', max: 9 }).send()).collection; let lost = 0
  const shaky = Object.create(client, { getTransactionNoCache: { value: async h => { if (lost > 0 && lost++ < 9) throw new Error('fetch failed: Unknown(OutPoint'); return client.getTransactionNoCache(h) } } }), s = other(shaky)
  const signer = Object.create(org, { sendTransaction: { value: async tx => { await org.sendTransaction(tx); lost = 1; throw new Error('fetch failed') } } })
  let hash; await assert.rejects(s.issue(signer, c, await at(ana)).send(), e => { hash = e.hash; return e.code === 'pending' }) // nobody could say whether it went, so it says which one to look for
  assert.ok(await client.getTransactionNoCache(hash))
  await new Promise(r => setTimeout(r, 15000)); assert.equal((await sorus.collection(c)).issued, 1)
  await assert.rejects(sorus.issue(org, c, await at(ana), { once: true }).build(), { code: 'exists' }); assert.deepEqual((await sorus.issue(org, c, [await at(ana), await at(joao), await at(joao)], { once: true }).build()).issued, [{ owner: await mine(joao), number: 2 }])
  lost = 9; const calm = Object.create(org, { sendTransaction: { value: async tx => { await org.sendTransaction(tx); throw new Error('fetch failed') } } }); const x = await s.issue(calm, c, await at(ana)).send(); assert.ok(x.hash); assert.equal((await sorus.collection(c)).issued, 2)
})
test('what was sent is there to read when send() comes back, also from a node whose index is slow', async () => {
  let old = null, slow = 0 // the shard's cell as the index had it, given for four seconds after the block
  const late = Object.create(client, { findCellsOnChain: { value: async function * (key, ...x) { for await (const c of client.findCellsOnChain(key, ...x)) { if (key.scriptType !== 'type') { yield c; continue } if (!old || c.outPoint.txHash === old.outPoint.txHash) { old = c; slow = 0 } else if (!slow) slow = Date.now(); if (slow && Date.now() - slow > 4000) { old = c; slow = 0 } yield old } } } })
  const s = other(late), made = await s.create(org, { name: 'Slow index', max: 2 }).send(); assert.equal((await s.collection(made.collection))?.issued, 0); await s.issue(org, made.collection, await at(ana)).send(); assert.equal((await s.collection(made.collection)).issued, 1)
  const g = await new Gatherer(s, org).start(), t = await (await g.issue(made.collection, await at(joao))).finished; assert.equal(t.state, 'done'); assert.equal((await s.collection(made.collection)).issued, 2); await g.stop()
})
test('an app with a shard of its own', async () => {
  const { shard: mineOnly } = await sorus.createShard(org), s = new Sorus({ client, shard: mineOnly, deps: sorus.deps }); assert.notEqual(s.shard, sorus.shard); const c = await s.create(org, { name: 'Alone', max: 1 }).send(); assert.equal((await s.collections()).length, 1); assert.equal(await sorus.collection(c.collection), null)
})
