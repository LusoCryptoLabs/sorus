// A thousand people at once, on a throwaway local node. Half are passkeys, half are keys, and none
// has CKB. They receive a badge each and then all sign a transfer at the same moment, next to bad
// intents of several kinds, a stranger who uses the same cells, and a second gatherer.
//   offckb node   (in another shell)      PEOPLE=1000 LANES=8 node crowd.mjs
import { writeFileSync } from 'node:fs'
import { ccc } from '@ckb-ccc/core'
import { p256 } from '@noble/curves/nist.js'
import { sha256 } from '@noble/hashes/sha2.js'
import * as S from './shard.mjs'
import { follow } from './read.mjs'
import { Gatherer } from './gather.mjs'
import { here, local } from './local.mjs'
import { serve } from './gather-server.mjs'

const N = Number(process.env.PEOPLE ?? 1000), L = Number(process.env.LANES ?? 8), { H, hex, bytes, u32 } = S, B = s => Buffer.from(s), sleep = ms => new Promise(r => setTimeout(r, ms))
let failed = 0; const log = { people: N, lanes: L, steps: [] }, ok = (c, m) => { if (!c) failed++; console.log(c ? 'ok  ' : 'FAIL', m); log.steps.push((c ? '' : 'FAIL ') + m) }
const { client, people, deps, shard, idOf, tip } = await local(), [, org, other, stranger] = people, ORG = await idOf(org)
const types = []; for (let i = 0; i < L; i++) types.push(await shard()); console.log(`${L} cells of 172 CKB, one collection`)

// ---- the crowd ----
const crowd = Array.from({ length: N }, (_, i) => {
  const sk = H(B('crowd'), u32(i))
  if (i % 2) { const pub = p256.getPublicKey(sk, false).slice(1), h = H(pub).slice(0, 20); return { owner: S.keyOwner(h, 1), sign: (t, until = 0) => { const ad = ccc.bytesConcat(sha256(B('localhost')), [5], [0, 0, 0, 1]), cd = B(JSON.stringify({ type: 'webauthn.get', challenge: B(t).toString('base64url'), origin: 'http://localhost', crossOrigin: false })); return S.signed(1, until, ccc.bytesConcat(h, S.u16(ad.length), ad, S.u16(cd.length), cd, pub, p256.sign(sha256(ccc.bytesConcat(ad, sha256(cd))), sk, { prehash: false }))) } } }
  const k = new ccc.SignerCkbPrivateKey(client, hex(sk)), h = bytes(ccc.hashCkb(k.publicKey)).slice(0, 20); return { owner: S.keyOwner(h, 0), sign: async (t, until = 0) => S.signed(0, until, ccc.bytesConcat(h, (await k.signMessage(t)).signature)) }
})
const events = []; const say = name => (what, d) => { events.push([name, what, d]); if (what === 'trouble') console.log('     trouble', name, d.why) }
const settle = async (g, list, what) => { const t0 = Date.now(); let last = ''; while (list.some(t => t.state === 'waiting' || t.state === 'sent')) { await sleep(500); const r = g.report(), s = `${r.done} done, ${r.refused} refused, ${r.waiting + r.sent} to go`; if (s !== last && (Date.now() - t0) % 8000 < 600) { console.log('    ', s); last = s } if (Date.now() - t0 > 900000) { ok(false, what + ': did not finish'); break } } return (Date.now() - t0) / 1000 }
const blocksOf = list => { const n = {}; for (const t of list) if (t.block) n[t.block] = (n[t.block] ?? 0) + 1; return n }
const span = n => { const k = Object.keys(n).map(Number); return Math.max(...k) - Math.min(...k) + 1 }, median = a => [...a].sort((x, y) => x - y)[a.length >> 1]

// ---- 1. a badge for each ----
const g = await new Gatherer({ client, signer: org, lanes: types, deps, onEvent: say('organizer') }).start(), salt = H(B('crowd event')), id = S.eventId(ORG, salt)
await settle(g, types.map((_, lane) => g.submit({ kind: 'create', lane, salt, max: 100000, terms: S.TERMS, data: B(JSON.stringify({ name: 'Crowd', lanes: types.map(t => t.args) })) })), 'create')
let b0 = await tip(); const given = crowd.map((p, i) => g.submit({ kind: 'issue', lane: i % L, id, to: p.owner, content: H(u32(i)) })); let secs = await settle(g, given, 'issue'), bl = blocksOf(given)
ok(given.every(t => t.state === 'done'), `${N} badges given: ${new Set(given.map(t => t.tx)).size} transactions, over ${span(bl)} blocks, at most ${Math.max(...Object.values(bl))} in one block, ${secs.toFixed(0)} s`); log.issue = { blocks: bl, seconds: secs }
// who got which number: read from the chain
const read = () => Promise.all(types.map(t => follow(client, t))), at = new Map(); (await read()).forEach((r, lane) => { for (const b of r.view.badges.values()) at.set(hex(b.owner), { ...b, lane }) }); ok(crowd.every(p => at.has(hex(p.owner))), 'every person owns one, read from the chain alone'); await g.stop()

// ---- 2. everyone at once ----
const shardId = types.map(t => bytes(t.hash())), want = new Map(), intents = []
const give = async (i, to, by = i, until = 0) => { const b = at.get(hex(crowd[i].owner)); return { kind: 'transfer', lane: b.lane, id: b.id, number: b.number, seq: b.seq, to, auth: await crowd[by].sign(S.text(shardId[b.lane], 'transfer', b, S.lines.transfer(to), until), until) } }
const bad = { 'signed by someone else': 12, 'a changed destination': 12, 'a badge that does not exist': 6, 'a time that has passed': 6, 'bad only for the scripts': 5 }, badOnes = []; let k = 0
for (const [what, n] of Object.entries(bad)) for (let j = 0; j < n; j++) { const i = k++, to = crowd[(i + 1) % N].owner; let x = what === 'signed by someone else' ? await give(i, to, i + 2) : what === 'a time that has passed' ? await give(i, to, i, 1000) : await give(i, to); if (what === 'a changed destination') x.to = crowd[(i + 7) % N].owner; if (what.startsWith('a badge')) x.number += 50000; if (what.startsWith('bad only')) { x.to = crowd[(i + 7) % N].owner; x.unchecked = true } badOnes.push([what, x]) }
for (let i = k; i < N; i++) { const to = crowd[(i + 1) % N].owner; intents.push([i, await give(i, to, i, i % 50 === 0 ? 4102444800 : 0)]); want.set(i, to) } console.log(`${intents.length} good intents and ${badOnes.length} bad ones, all handed over together`)
// two gatherers with different money; the second gets only a part, and all of it is also with the first
const A = await new Gatherer({ client, signer: other, lanes: types, deps, onEvent: say('A') }).start(), Z = await new Gatherer({ client, signer: people[4], lanes: types, deps, onEvent: say('Z') }).start(20000000000n)
const mixed = [...intents.map(([i, x]) => [x, i]), ...badOnes.map(([w, x]) => [x, w])].sort(() => Math.random() - .5); b0 = await tip(); const tickets = mixed.map(([x, w]) => [A.submit(x), w]), twice = intents.filter((_, n) => n % 4 === 0).map(([, x]) => Z.submit(x))
// a stranger who knows nothing of either keeps using two of the cells
const S0 = new Gatherer({ client, signer: org, lanes: types.slice(0, 2), deps, onEvent: say('stranger') }); await S0.start(20000000000n); const odd = []; for (let n = 0; n < 6; n++) { odd.push(S0.submit({ kind: 'issue', lane: n % Math.min(2, L), id, to: crowd[0].owner, content: H(u32(n)) })); await sleep(1500) }
secs = await settle(A, tickets.map(t => t[0]), 'transfers'); await settle(Z, twice, 'second gatherer'); await settle(S0, odd, 'stranger'); await Promise.all([A.stop(), Z.stop(), S0.stop()])
const good = tickets.filter(t => typeof t[1] === 'number').map(t => t[0]), notGood = tickets.filter(t => typeof t[1] === 'string'); bl = blocksOf([...good, ...twice].filter((t, i, a) => a.findIndex(u => u.tx === t.tx && u.id === t.id) === i))
ok(good.every(t => t.state === 'done'), `${good.filter(t => t.state === 'done').length} of ${good.length} good transfers done, the last ${(Math.max(...good.map(t => t.took ?? 0)) / 1000).toFixed(0)} s after everyone handed theirs over`); for (const t of good.filter(t => t.state !== 'done').slice(0, 5)) console.log('     ', t.state, t.why)
const why = {}; for (const [t, w] of notGood) { const s = `${w}: ${t.state}, ${t.why}`; why[s] = (why[s] ?? 0) + 1 } ok(notGood.every(([t]) => t.state === 'refused'), `${notGood.length} bad ones refused:`); for (const [s, n] of Object.entries(why)) { console.log(`       ${n} x ${s}`); log.steps.push(`  ${n} x ${s}`) }
const end = await read(), owner = new Map(); end.forEach((r, lane) => { for (const b of r.view.badges.values()) owner.set(lane + ':' + b.number, hex(b.owner)) })
ok([...want].every(([i, to]) => { const b = at.get(hex(crowd[i].owner)); return owner.get(b.lane + ':' + b.number) === hex(to) }), 'on the chain every badge is with the person its owner chose')
ok([...Array(k).keys()].every(i => { const b = at.get(hex(crowd[i].owner)); return owner.get(b.lane + ':' + b.number) === hex(crowd[i].owner) }), 'and the badges of the bad intents did not move'); ok(odd.every(t => t.state === 'done'), "the stranger's six updates went in as well")
// how it went, from the chain: the blocks of the transfers
const txs = {}; for (const r of end) for (const a of r.actions) if (a.kind === 'transfer') txs[a.tx] = (txs[a.tx] ?? 0) + 1; const per = {}; for (const [h, n] of Object.entries(txs)) { const b = Number((await client.getTransaction(h)).blockNumber); per[b] = (per[b] ?? 0) + n }
log.transfers = { transactions: Object.keys(txs).length, blocks: per, perTransaction: median(Object.values(txs)), waitSeconds: { median: median(good.map(t => t.took ?? 0)) / 1000, last: Math.max(...good.map(t => t.took ?? 0)) / 1000 }, A: { ...A.stats, fees: Number(A.stats.fees) / 1e8 }, Z: { ...Z.stats, fees: Number(Z.stats.fees) / 1e8 }, refusedWhy: why }
ok(true, `${good.length} transfers in ${Object.keys(txs).length} transactions over ${span(per)} blocks, at most ${Math.max(...Object.values(per))} in one block; waiting: half under ${log.transfers.waitSeconds.median.toFixed(0)} s`); ok(true, `fees of the first gatherer: ${log.transfers.A.fees} CKB; times someone else got in first: ${A.stats.resyncs + Z.stats.resyncs}`)
// ---- 3. a gatherer that dies half way, and another one takes over, through the door ----
{
  const now = new Map(); end.forEach((r, lane) => { for (const b of r.view.badges.values()) if (!b.burned) now.set(lane + ':' + b.number, { ...b, lane }) })
  const byOwner = new Map(crowd.map(p => [hex(p.owner), p])), some = [...now.values()].filter(b => byOwner.has(hex(b.owner)) && b.seq === 1).slice(0, Math.min(300, N >> 1)), ask = []
  for (const b of some) ask.push({ kind: 'unlist', lane: b.lane, id: hex(b.id), number: b.number, seq: b.seq, auth: hex(await byOwner.get(hex(b.owner)).sign(S.text(shardId[b.lane], 'unlist', b, []))) })
  const door = async (g, port) => { const server = await serve(g, port), at = `http://127.0.0.1:${port}`; return { server, send: async list => (await fetch(at + '/intents', { method: 'POST', body: JSON.stringify(list) })).json(), see: async id => (await fetch(at + '/tickets/' + id)).json() } }
  const first = await new Gatherer({ client, signer: other, lanes: types, deps, onEvent: say('first') }).start(20000000000n), d1 = await door(first, 8901), t1 = await d1.send(ask)
  while (!t1.some(t => first.tickets.get(t.id).state !== 'waiting')) await sleep(50); await first.stop(); d1.server.close(); const sentBefore = t1.filter(t => first.tickets.get(t.id).state !== 'waiting').length // gone, with things in flight and things not sent
  const second = await new Gatherer({ client, signer: people[4], lanes: types, deps, onEvent: say('second') }).start(20000000000n), d2 = await door(second, 8902), t2 = await d2.send(ask)
  ok(!('error' in t2) && t2.every(t => t.id), `${ask.length} intents handed over again to another gatherer, ${sentBefore} of them already sent by the one that stopped`)
  const broken = await d2.send([{ kind: 'transfer' }, { ...ask[0], number: -1 }, { ...ask[0], auth: '0x00' }, 7, { ...ask[0], kind: 'mint' }]); ok(broken.every(t => t.state === 'refused' && t.why), 'five malformed intents answered one by one: ' + broken.map(t => t.why).join(' / ').slice(0, 170))
  await settle(second, t2.map(t => second.tickets.get(t.id)), 'takeover'); const seen = []; for (const t of t2) seen.push(await d2.see(t.id)); await second.stop(); d2.server.close()
  const last = await read(), once = some.every(b => last[b.lane].view.badge(b.id, b.number).seq === 2), how = {}; for (const t of seen) { const k = t.state + (t.why ? ', ' + t.why : ''); how[k] = (how[k] ?? 0) + 1 }
  ok(once && seen.every(t => t.state === 'done'), `each was done exactly once; the second gatherer says: ${JSON.stringify(how)}`); log.takeover = { intents: ask.length, sentBefore, how }
}
writeFileSync(here('./devnet-crowd.json'), JSON.stringify(log, null, 1) + '\n'); console.log('failed', failed); process.exit(failed ? 1 : 0)
