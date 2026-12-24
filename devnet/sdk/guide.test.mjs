// Runs the blocks of docs/GUIDE.md as they are written, in order, on a throwaway local node. The page's
// block runs in Chromium with a virtual passkey.   PLAYWRIGHT=<path to playwright> node --test sdk/guide.test.mjs
import test from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { createRequire } from 'node:module'
import { readFileSync } from 'node:fs'
import * as core from '@ckb-ccc/core'
import { local } from '../shard/local.mjs'
import * as pkg from './index.mjs'

test('the guide, from top to bottom', async () => {
  const md = readFileSync(new URL('../../docs/GUIDE.md', import.meta.url), 'utf8').replaceAll('\r', ''), blocks = [...md.matchAll(/^```js( browser)?\n([\s\S]*?)^```/gm)], page_ = blocks.find(b => b[1])[2]
  const { client, people, deps, shard } = await local(), [, org, a, j, m] = people, sorus = new pkg.Sorus({ client, shard: await shard(), deps }), at = async s => (await s.getRecommendedAddressObj()).toString()
  const srv = createServer((q, r) => r.setHeader('content-type', 'text/html').end('<title>guide</title>')); await new Promise(r => srv.listen(0, r))
  const b = await createRequire(import.meta.url)(process.env.PLAYWRIGHT ?? 'playwright').chromium.launch(), page = await b.newPage(), cdp = await page.context().newCDPSession(page)
  try {
    await cdp.send('WebAuthn.enable'); await cdp.send('WebAuthn.addVirtualAuthenticator', { options: { protocol: 'ctap2', transport: 'internal', hasResidentKey: true, hasUserVerification: true, isUserVerified: true } })
    await page.goto(`http://localhost:${srv.address().port}/`)
    const person = await page.evaluate(`(async () => { ${page_}\n window.signWithPasskey = signWithPasskey; return person })()`), said = []
    const code = blocks.filter(x => !x[1]).map(x => x[2]).join('\n').replace(/^import .*$/gm, '').replace('Sorus.testnet()', 'LOCAL')
    const names = { ccc: core.ccc, ...pkg, LOCAL: sorus, PRIVATE_KEY: org.privateKey, ORDER_KEY: '0x' + '42'.repeat(32), ana: await at(a), joao: await at(j), maria: await at(m), anaSigner: a, joaoSigner: j, pictureBytes: new Uint8Array(3000).fill(7), person, signWithPasskey: (t, who) => page.evaluate(([x, y]) => window.signWithPasskey(x, y), [t, who]), console: { log: (...x) => said.push(x) } }
    const end = await new (Object.getPrototypeOf(async () => {}).constructor)(...Object.keys(names), code + '\nreturn { made, number, picture, more, tickets, proven, order, theirsNow, pair, wanted, handed, sent, party, own, whole, passes, lanes, festival }')(...Object.values(names))
    const id = end.made.collection, ana_ = await sorus.owner(await at(a)), joao_ = await sorus.owner(await at(j)), own = async n => (await sorus.badge(id, n)).owner, mine = await sorus.owner(await at(m))
    assert.deepEqual(end.made.numbers, [1, 2]); assert.equal(end.more.numbers[0], 3); assert.equal(end.picture.type, 'image/webp'); assert.equal(end.picture.data.length, 3000); assert.equal(end.number, 4)
    assert.equal(end.theirsNow, true); assert.equal(await own(end.order.numbers[0]), pkg.passkeyOwner(person.publicKey)); assert.equal(await own(1), mine); assert.equal(await own(4), mine); assert.equal((await sorus.badge(id, 2)).state, 'burned'); assert.deepEqual([end.proven.badge.owner, end.proven.badge.state, end.proven.collection.name], [mine, 'live', 'CKB Meetup Porto']); assert.deepEqual((await sorus.badgesIn(end.tickets.collection)).map(b => b.state), ['revoked', 'live', 'live']); assert.equal((await sorus.badge(end.tickets.collection, 2)).owner, mine); assert.ok(said.some(x => x[0] === 'CKB Meetup Porto number 1 of 40'))
    assert.equal((await sorus.badge(end.pair.collection, 1)).owner, pkg.passkeyOwner(person.publicKey)); assert.equal((await sorus.badge(end.pair.collection, 2)).owner, ana_); assert.deepEqual(end.handed.map(t => [t.state, t.number]), [['done', 1], ['done', 2], ['done', 3]]); assert.equal(end.sent.state, 'done'); assert.equal((await end.own.badge(end.party.collection, 3)).owner, mine)
    assert.deepEqual([end.whole.max, end.whole.issued, end.passes.map(t => t.number)], [20000, 3, [1, 2, 3]]); assert.equal((await end.lanes.badge(end.festival.collection, 1)).owner, joao_)
  } finally { await b.close(); srv.close() }
})
