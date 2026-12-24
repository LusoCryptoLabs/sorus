// The gatherer and a collection over several shards, on a throwaway local node.
//   offckb node   (in another shell)      node --test sdk/crowd.test.mjs
import test, { after } from 'node:test'
import assert from 'node:assert/strict'
import { ccc } from '@ckb-ccc/core'
import { p256 } from '@noble/curves/nist.js'
import { sha256 } from '@noble/hashes/sha2.js'
import { local } from '../shard/local.mjs'
import { Sorus, Lanes, Gatherer, passkeyOwner, verify } from './index.mjs'

const { client, people, deps, shard } = await local(), [, org, ana, joao, relay, maria] = people, at = async s => (await s.getRecommendedAddressObj()).toString(), te = new TextEncoder()
const passkey = () => { const secret = p256.utils.randomSecretKey(), publicKey = ccc.hexFrom(p256.getPublicKey(secret, false).slice(1)); return { publicKey, owner: passkeyOwner(publicKey), sign: text => { const ad = ccc.bytesConcat(sha256(te.encode('example.com')), [5, 0, 0, 0, 1]), cd = te.encode(JSON.stringify({ type: 'webauthn.get', challenge: Buffer.from(text).toString('base64url'), origin: 'https://example.com' })); return { publicKey, message: ccc.hexFrom(ccc.bytesConcat(ad, cd)), signature: ccc.hexFrom(p256.sign(sha256(ccc.bytesConcat(ad, sha256(cd))), secret, { prehash: false })) } } } }
const types = [await shard(), await shard(), await shard()], lanes = new Lanes({ client, shards: types, deps }), crowd = Array.from({ length: 70 }, passkey), all = ts => Promise.all(ts.map(t => t.finished)), count = ts => ts.filter(t => t.why).slice(0, 3).forEach(t => console.log('  ', t.state, t.why)) ?? ts.reduce((n, t) => ({ ...n, [t.state]: (n[t.state] ?? 0) + 1 }), {})
let id; const running = new Set(); after(() => Promise.all([...running].map(g => g.stop())))

test('one collection made in three shards, and one that is not whole', async () => {
  for (const x of [{ max: 2 }, { max: 71, issue: [] }, { max: 71, about: { lanes: [] } }, { max: 71, colour: 1 }, { max: 71, royalty: 9000 }]) await assert.rejects(lanes.create(org, { name: 'Wide', ...x }), { code: 'input' }, JSON.stringify(x))
  for (const shards of [[types[0]], [types[0], types[0]], [types[0], { ...types[1], codeHash: types[0].args.slice(0, 66) }]]) assert.throws(() => new Lanes({ client, shards, deps }), { code: 'input' })
  let n = 0; const stops = Object.create(org, { sendTransaction: { value: tx => { if (n++) throw new Error('User rejected'); return org.sendTransaction(tx) } } })
  await assert.rejects(lanes.create(stops, { name: 'Wide', max: 71, royalty: 500, about: { place: 'Porto' } }), { code: 'signer' }); const first = (await lanes.lanes[0].collections()).find(c => c.name === 'Wide'); assert.ok(first); await assert.rejects(lanes.collection(first.id), { code: 'not-found' }) // made in one shard of three
  await assert.rejects(lanes.create(org, { name: 'Wide', max: 80, royalty: 500, about: { place: 'Porto' } }), { code: 'exists' })
  const made = await lanes.create(org, { name: 'Wide', max: 71, royalty: 500, about: { place: 'Porto' } }); id = made.collection; assert.equal(id, first.id); assert.equal(made.hashes.length, 2); await assert.rejects(lanes.create(org, { name: 'Wide', max: 71, royalty: 500, about: { place: 'Porto' } }), { code: 'exists' })
  const c = await lanes.collection(id); assert.deepEqual([c.name, c.max, c.issued, c.lanes.map(l => l.max), c.about.place], ['Wide', 71, 0, [24, 24, 23], 'Porto'])
  const found = await Lanes.of(lanes.lanes[2], id); assert.deepEqual(found.args, lanes.args); await assert.rejects(new Lanes({ client, shards: [types[1], types[0], types[2]], deps }).collection(id), { code: 'not-found' }) // in another order the numbers would be others
  const alone = (await lanes.lanes[1].create(org, { name: 'Alone', max: 2, issue: await at(maria) }).send()).collection; await assert.rejects(Lanes.of(lanes.lanes[1], alone), { code: 'not-found' }); assert.equal((await lanes.badgesOf(await at(maria))).length, 0)
})
test('the numbers go round the shards, and every call takes them', async () => {
  const r = await lanes.issue(org, id, [await at(ana), await at(ana)]).send(); assert.deepEqual(r.numbers, [1, 4]); assert.deepEqual((await lanes.issue(org, id, await at(joao)).send()).numbers, [2])
  await assert.rejects(lanes.issue(org, id, [await at(ana), await at(joao)], { once: true }).build(), { code: 'exists' }); await assert.rejects(lanes.issue(org, id, Array(25).fill(await at(ana))).build(), { code: 'full' })
  const [x, y] = await Promise.all([1, 2].map(async () => lanes.issue(org, id, await at(maria), { once: true }).send().catch(e => e.code))); assert.deepEqual([x.numbers, y], [[3], 'exists']) // asked for twice at once, in shards that do not see each other
  assert.deepEqual((await lanes.badgesOf(await at(ana))).map(b => b.number), [1, 4]); assert.deepEqual((await lanes.badgesIn(id)).map(b => b.number), [1, 2, 3, 4]); assert.equal(await lanes.badge(id, 5), null)
  await lanes.give(ana, id, 4, await at(joao)).send(); assert.equal((await lanes.badge(id, 4)).owner, await lanes.lanes[0].owner(await at(joao))); assert.deepEqual((await lanes.history(id, 4)).map(h => h.action), ['issue', 'give'])
  const p = await lanes.proof(id, 4); assert.equal(p.lane, 0); const v = verify(p, await lanes.root(p.lane)); assert.equal(lanes.number(p.lane, v.badge.number), 4); assert.equal(verify(p, await lanes.root(1)), null)
  await assert.rejects(lanes.text('swap', id, 2, { for: { number: 1 } }), /different shards/); assert.throws(() => lanes.revoke(org, id, [1, 2]), { code: 'input' }); assert.throws(() => lanes.where(0), { code: 'input' }); assert.throws(() => lanes.carry(org, { collection: id, number: 1, shard: '0x00' }, {}), { code: 'input' })
})
test('a crowd is given badges, signs, and swaps, through the gatherer', async () => {
  for (const [a, b, o] of [[{}, org], [lanes, {}], [lanes, org, { each: '50' }], [lanes, org, { lanes: 2 }]]) assert.throws(() => new Gatherer(a, b, o), { code: 'input' })
  const events = []; let g = new Gatherer(lanes, org, { onEvent: (k, d) => { events.push(k); if (k === 'trouble') console.log(d) } }); await assert.rejects(g.issue(id, crowd[0].owner), { code: 'input' }); running.add(await g.start())
  const some = crowd.slice(0, 50), first = await g.issue(id, some.map(p => p.owner), { once: true }), again = await g.issue(id, some.map(p => p.owner), { once: true }); assert.deepEqual(again.map(t => t.id), first.map(t => t.id))
  await all(first); assert.deepEqual(count(first), { done: 50 }); assert.deepEqual(first.map(t => t.number).sort((a, b) => a - b), Array.from({ length: 50 }, (_, i) => i + 5)); assert.ok(new Set(first.map(t => t.hash)).size <= 6); assert.equal(g.ticket(first[0].id).number, first[0].number); assert.equal(JSON.parse(JSON.stringify(first[0])).state, 'done'); assert.equal(g.ticket('x'), null)
  for (const [i, t] of first.entries()) if (i % 7 === 0) assert.equal((await lanes.badge(id, t.number)).owner, some[i].owner)
  // this wallet does something else, and takes what one shard pays from
  const cell = []; for await (const c of client.findCellsOnChain({ script: (await org.getRecommendedAddressObj()).script, scriptType: 'lock', scriptSearchMode: 'exact', withData: true }, 'desc', 20)) if (c.cellOutput.capacity < 20000000001n && c.cellOutput.capacity > 19000000000n) cell.push(c)
  assert.ok(cell.length >= 3); const tx = ccc.Transaction.from({ inputs: cell.slice(0, 3), outputs: [{ lock: (await maria.getRecommendedAddressObj()).script, capacity: 30000000000n }] }); await tx.completeFeeBy(org, 1000n); await client.waitTransaction(await org.sendTransaction(tx), 0, 120000)
  // everybody gives theirs to the next, half of them with no time limit, next to texts that are not good
  const texts = await Promise.all(some.map((p, i) => lanes.text('give', id, first[i].number, { to: some[(i + 1) % 50].owner, seconds: i % 2 ? 3600 : 0 }))), signed = texts.map((t, i) => some[i].sign(t.text))
  const bad = g.carry([texts[0], { ...texts[1], to: crowd[9].owner }, { ...texts[2], number: 20 }], [some[5].sign(texts[0].text), signed[1], signed[2]]); await all(bad); assert.deepEqual(count(bad), { refused: 3 }); assert.ok(bad.every(t => t.why))
  assert.throws(() => g.carry([{ ...texts[0], shard: '0x' + '11'.repeat(32) }], [signed[0]]), { code: 'input' }); assert.throws(() => g.carry(texts, signed.slice(1)), { code: 'input' })
  const given = g.carry(texts, signed), twice = g.carry(texts[3], signed[3]); await all([...given, twice]); assert.deepEqual(count(given), { done: 50 }); assert.equal(twice.state === 'done' || /moved/.test(twice.why), true); assert.ok(!events.includes('trouble'))
  for (const i of [0, 1, 24, 49]) assert.equal((await lanes.badge(id, first[i].number)).owner, some[(i + 1) % 50].owner)
  // two of one shard swap
  const [a, b] = [0, 1, 2, 3, 4, 5, 6, 7].filter(i => lanes.where(first[i].number).lane === lanes.where(first[0].number).lane), [m, n] = [a, b].map(i => first[i].number), holder = i => some[(i + 1) % 50], x = await lanes.text('swap', id, m, { for: { number: n } }), y = await lanes.text('swap', id, n, { for: { number: m } })
  assert.throws(() => g.swap([x], [holder(a).sign(x.text)]), { code: 'input' }); const s = await g.swap([x, y], [holder(a).sign(x.text), holder(b).sign(y.text)]).finished; assert.equal(s.state, 'done', s.why); assert.equal((await lanes.badge(id, m)).owner, holder(b).owner)
  // a collection made while it runs, over the same shards
  const late = (await lanes.create(maria, { name: 'Later', max: 3 })).collection; await lanes.handOver(maria, late, { issuer: await at(org) }); const l = await g.issue(late, [ana, joao, maria, relay].map((_, i) => crowd[i].owner)); await all(l); assert.deepEqual(count(l), { done: 3, refused: 1 }); assert.equal((await lanes.collection(late)).issued, 3)
  await g.stop(); await assert.rejects(g.issue(id, crowd[0].owner), { code: 'input' })
  // another one starts from nothing: whoever has a badge keeps the number, and the last numbers go to who came first
  g = await new Gatherer(await Lanes.of(lanes.lanes[1], id), org).start(); running.add(g); const known = new Map((await lanes.badgesIn(id)).map(b => [b.owner, b.number])), rest = await g.issue(id, crowd.map(p => p.owner), { once: true }); await all(rest); await g.stop()
  assert.deepEqual(count(rest), { done: 67, refused: 3 }); assert.ok(rest.slice(0, 50).every((t, i) => t.number === known.get(some[i].owner))); const c = await lanes.collection(id); assert.deepEqual([c.issued, c.max], [71, 71]); assert.equal(new Set((await lanes.badgesIn(id)).map(b => b.number)).size, 71)
})
test('a gatherer with one shard, and one that is not the organizer until it is named', async () => {
  const sorus = new Sorus({ client, shard: await shard(), deps }), one = (await sorus.create(org, { name: 'One', max: 5 }).send()).collection, g = await new Gatherer(sorus, relay).start(), t = running.add(g) && await (await g.issue(one, crowd[0].owner)).finished; assert.equal(t.state, 'refused'); assert.match(t.why, /organizer/)
  await sorus.handOver(org, one, { issuer: await at(relay) }).send(); const ok = await (await g.issue(one, crowd[0].owner)).finished; assert.equal(ok.state, 'done', ok.why); assert.equal(ok.number, 1)
  const [x, y] = await Promise.all([g.issue(one, crowd[1].owner).then(t => t.finished), sorus.create(relay, { name: 'Same wallet', max: 1 }).send()]); assert.equal(x.state, 'done'); assert.ok(y.hash) // the wallet that pays does something else at the same time
  await g.stop(); assert.ok((await sorus.createShard(relay)).hash); assert.ok((await sorus.createShard(relay)).hash) // and after it, with cells that are not spent
  const poor = new ccc.SignerCkbPrivateKey(client, '0x' + '77'.repeat(32)); await assert.rejects(new Gatherer(sorus, poor).start(), { code: 'funds' })
})
test('the organizer names an issuer in every shard, and the same call goes on after it stops', async () => {
  const w = (await lanes.create(org, { name: 'Handed', max: 6 })).collection; await lanes.lanes[0].handOver(org, w, { issuer: await at(relay) }).send(); assert.equal((await lanes.collection(w)).issuer, null)
  assert.equal((await lanes.handOver(org, w, { issuer: await at(relay) })).hashes.length, 2); assert.equal((await lanes.collection(w)).issuer, await lanes.lanes[0].owner(await at(relay))); await assert.rejects(lanes.handOver(org, w, { issuer: await at(relay) }), { code: 'input' }); assert.deepEqual((await lanes.issue(relay, w, await at(ana)).send()).numbers, [1])
})
