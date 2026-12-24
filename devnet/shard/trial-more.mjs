// The rest on testnet, with real transactions (faucet CKB): taking a badge off sale, a
// sale in a token with a royalty, an event and its badges moving to another shard, and a gatherer
// with two shards and people who hold no CKB. What must be refused is run by a node and not sent.
//   SEND=1 node shard/trial-more.mjs     goes on from the step where the last run stopped
import { readFileSync, writeFileSync, existsSync } from 'node:fs'
import { ccc } from '@ckb-ccc/core'
import { p256 } from '@noble/curves/nist.js'
import { sha256 } from '@noble/hashes/sha2.js'
import * as S from './shard.mjs'
import { siteEvents } from './site-events.mjs'
import { Live, toTx, passkeyFields } from './live.mjs'
import { Gatherer } from './gather.mjs'

if (process.env.SEND !== '1') { console.log('this trial only runs with SEND=1'); process.exit(0) }
const { act, hex, bytes, ZERO, H } = S, B = s => Buffer.from(s), CKB = 100000000n, URL_ = 'https://testnet.ckb.dev/', here = p => new URL(p, import.meta.url), LOG = here('./testnet-trial-more.json'), sleep = ms => new Promise(r => setTimeout(r, ms))
const cfg = JSON.parse(readFileSync(here('./testnet-v3.json'), 'utf8')), client = new ccc.ClientPublicTestnet({ url: URL_ })
if (client.addressPrefix !== 'ckt') throw new Error('testnet only')
const signer = f => new ccc.SignerCkbPrivateKey(client, readFileSync(process.env.KEYS + '/' + f, 'utf8').trim()), org = signer('pulse-badge-testnet.key'), bot = signer('badge-bot-testnet.key'), user = signer('badge-user-testnet.key')
const lockOf = async s => (await s.getRecommendedAddressObj()).script, [orgLock, botLock, userLock] = await Promise.all([org, bot, user].map(lockOf)), [ORG, BOT, USER] = [orgLock, botLock, userLock].map(l => bytes(l.hash()))
const person = (seed, pass) => {
  const sk = H(B('trial3'), S.u32(seed)); if (!pass) { const k = new ccc.SignerCkbPrivateKey(client, hex(sk)), h = bytes(ccc.hashCkb(k.publicKey)).slice(0, 20); return { owner: S.keyOwner(h, 0), sign: async (t, u = 0) => S.signed(0, u, ccc.bytesConcat(h, (await k.signMessage(t)).signature)) } }
  const pub = p256.getPublicKey(sk, false).slice(1); return { owner: S.keyOwner(H(pub).slice(0, 20), 1), sign: async (t, u = 0) => { const ad = ccc.bytesConcat(sha256(B('localhost')), [5], [0, 0, 0, 1]), cd = B(JSON.stringify({ type: 'webauthn.get', challenge: B(t).toString('base64url'), origin: 'http://localhost', crossOrigin: false })); return passkeyFields({ publicKey: hex(pub), message: hex(ccc.bytesConcat(ad, cd)), signature: hex(p256.sign(sha256(ccc.bytesConcat(ad, sha256(cd))), sk, { prehash: false })) }, u, p256).fields } }
}
const zoe = person(1, false), pia = person(2, true), log = existsSync(LOG) ? JSON.parse(readFileSync(LOG, 'utf8')) : { sent: [], refused: [] }, save = () => writeFileSync(LOG, JSON.stringify(log, null, 1) + '\n'); let failed = 0
const say = (ok, m) => { if (!ok) failed++; console.log(ok ? 'ok  ' : 'FAIL', m); return ok }
async function plain(name, who, make) { if (log[name]) return log[name]; const tx = await make(); await tx.completeInputsByCapacity(who); if (name.startsWith('shard')) tx.outputs[0].type = ccc.Script.from({ ...tx.outputs[0].type, args: hex(ccc.bytesConcat(ccc.hashTypeId(tx.inputs[0], 0), cfg.guard.codeHash)) }); await tx.completeFeeBy(who); const h = await who.sendTransaction(tx); await client.waitTransaction(h, 1, 600000); log[name] = { tx: h, type: { codeHash: tx.outputs[0].type.codeHash, hashType: tx.outputs[0].type.hashType, args: tx.outputs[0].type.args } }; save(); say(true, `${name}: ${h}`); return log[name] }

const s = new Live(client, cfg.shard, cfg.deps), newShard = () => { const tx = ccc.Transaction.from({ outputs: [{ lock: { codeHash: cfg.guard.codeHash, hashType: 'type', args: '0x' }, type: { codeHash: cfg.type.codeHash, hashType: 'type', args: '0x' + '00'.repeat(64) } }], outputsData: [S.cellData(ZERO, 0)] }); tx.addCellDeps(...cfg.deps); return tx }
const t = new Live(client, (await plain('shard T', org, newShard)).type, cfg.deps)
/** o.first: a cell dep before the others. o.edit: more inputs and outputs. */
async function signed(l, r, who, acts, { first, edit, ...o }) { const tx = toTx(await l.prepare(r, acts, o)); if (first) tx.cellDeps.unshift(ccc.CellDep.from(first)); if (edit) await edit(tx); await tx.completeFeeBy(who); return who.signTransaction(tx) }
async function step(name, l, who, now) {
  if (log.sent.some(x => x.name === name)) return
  const r = await l.load(), { acts, ...o } = await now(r), tx = await signed(l, r, who, acts, o), cycles = Number(await client.estimateCycles(tx)), fee = Number(await tx.getFee(client)) / 1e8, h = await client.sendTransaction(tx); await client.waitTransaction(h, 1, 600000)
  let n; for (let i = 0; i < 60; i++) { n = await l.load().catch(() => null); if (n?.tip === h) break; await sleep(1000) }
  say(n?.tip === h, `${name}: ${h}, ${cycles} cycles, ${fee} CKB, the reader's tree is the chain's`); log.sent.push({ name, tx: h, cycles, bytes: tx.toBytes().length + 4, feeCKB: fee }); save()
}
async function refuse(name, code, l, who, now) {
  if (log.refused.some(x => x.name === name)) return; const r = await l.load(), { acts, ...o } = await now(r); let got
  try { await client.estimateCycles(await signed(l, r, who, acts, o)); got = 'accepted' } catch (e) { got = Number(String(e.message).match(/error code (-?\d+)/)?.[1]) || String(e.message).slice(0, 200) }
  if (say(got === code, `refused, ${name}: ${got}`)) { log.refused.push({ name, code }); save() }
}
const C = n => new Uint8Array(32).fill(n), T = (l, k, b, x, u) => S.text(l.id, k, b, x, u)

// ---- a sale in a token ----
const G = siteEvents(ORG).gravuras.event.id, art = r => r.view.badge(G, 2), xudt = await client.getKnownScript(ccc.KnownScript.XUdt), token = ccc.Script.from({ codeHash: xudt.codeHash, hashType: xudt.hashType, args: orgLock.hash() }), other = ccc.Script.from({ codeHash: xudt.codeHash, hashType: xudt.hashType, args: botLock.hash() })
const mintToken = (type, who) => async () => { const tx = ccc.Transaction.from({ outputs: [{ lock: botLock, type, capacity: 145n * CKB }], outputsData: [hex(S.u128(1000))] }); await tx.addCellDepsOfKnownScripts(client, ccc.KnownScript.XUdt); return tx }
const good = await plain('token', org, mintToken(token)), fake = await plain('another token', bot, mintToken(other))
const price = S.fixed(USER, 600n, { currency: bytes(token.hash()) })
await step('issue Gravuras 2 to a wallet', s, org, r => ({ acts: act.issue(r.view.events.get(hex(G)), [{ to: USER, content: C(0x32) }]) }))
await step('put it on sale for CKB', s, user, r => ({ acts: act.list(art(r), S.fixed(USER, 700n * CKB)) }))
await step('take it off sale', s, user, r => ({ acts: act.unlist(art(r)) }))
await step('put it on sale for 600 of a token', s, user, r => ({ acts: act.list(art(r), price) }))
const buy = (r, seller, royalty, src = good, type = token) => ({ acts: act.fill(BOT, art(r), { event: r.view.events.get(hex(G)) }), edit: async tx => {
  for (const [lock, n] of [[userLock, seller], [orgLock, royalty], [botLock, 1000n - seller - royalty]]) tx.addOutput({ lock, type, capacity: 145n * CKB }, hex(S.u128(n)))
  tx.addInput({ previousOutput: { txHash: src.tx, index: 0 } }); await tx.addCellDepsOfKnownScripts(client, ccc.KnownScript.XUdt) } })
await refuse('the seller 1 token short', 27, s, bot, r => buy(r, 569n, 30n)); await refuse('the royalty 1 token short', 27, s, bot, r => buy(r, 570n, 29n)); await refuse('paid in another token', 27, s, bot, r => buy(r, 570n, 30n, fake, other))
await step('bought for 600 of the token: 570 to the seller, 30 to the organizer', s, bot, r => buy(r, 570n, 30n))

// ---- moving to another shard ----
const M = act.create(ORG, H(B('trial3 move')), 10, S.TERMS, B(JSON.stringify({ name: 'Mudança de célula', kind: 'badge' }))), id = M.event.id, old = (r, n) => r.view.badge(id, n), dep = r => ({ outPoint: { txHash: r.tip, index: r.index }, depType: 'code' })
await step('an event that will move', s, org, () => ({ acts: M })); await step('its badges, to a key and a passkey', s, org, r => ({ acts: act.issue(r.view.events.get(hex(id)), [zoe, pia].map((p, i) => ({ to: p.owner, content: C(0x41 + i) }))) }))
const sr = async () => s.load(), proof = (r, k) => r.view.tree.proof([k]), ev0 = r => r.view.events.get(hex(id)), importE = async (as = ORG) => { const r = await sr(); return { acts: act.importEvent({ ...ev0(r), gone: undefined, organizer: as }, s.id, 0, proof(r, S.eventKey(id))), first: dep(r) } }
await refuse('an event that did not leave its shard', 49, t, org, () => importE())
await step('the organizer sends the event out, and both owners sign for their badges', s, org, async r => { const l = S.lines.export(t.id), [a, b] = [old(r, 1), old(r, 2)]; return { acts: [act.exportEvent(ev0(r), t.id), act.export(a, t.id, await zoe.sign(T(s, 'export', a, l))), act.export(b, t.id, await pia.sign(T(s, 'export', b, l)))] } })
await refuse('a badge that left is given away in the old shard', 21, s, bot, async r => { const a = { ...old(r, 1), gone: undefined }; return { acts: act.transfer(a, BOT, await zoe.sign(T(s, 'transfer', a, S.lines.transfer(BOT)))) } })
await refuse('someone else brings the event in', 49, t, bot, () => importE(BOT)); await step('the organizer brings the event in', t, org, () => importE())
const newId = S.importedId(s.id, id), importB = (n, owner) => async r => { const o = await sr(), b = { ...old(o, n), gone: undefined }; return { acts: act.importBadge(r.view.events.get(hex(newId)), { ...b, owner: owner ?? b.owner }, [], 0, proof(o, S.badgeKey(id, n))), first: dep(o) } }
await refuse('a badge claimed by someone else', 49, t, bot, importB(1, BOT)); await step('badge 1 arrives, sent by anyone', t, bot, importB(1)); await refuse('the same badge arrives twice', 21, t, bot, importB(1)); await step('badge 2 arrives', t, bot, importB(2))
await step('the key gives its badge in the new shard', t, bot, async r => { const b = r.view.badge(newId, 1); return { acts: act.transfer(b, BOT, await zoe.sign(T(t, 'transfer', b, S.lines.transfer(BOT)))) } })

// ---- a gatherer, two shards, people with no CKB ----
if (!log.gathered) {
  const u = new Live(client, (await plain('shard U', org, newShard)).type, cfg.deps), lanes = [t, u], N = 60, folk = Array.from({ length: N }, (_, i) => person(100 + i, i % 2)), salt = H(B('trial3 crowd ' + Date.now())), eid = S.eventId(ORG, salt)
  const g = await new Gatherer({ client, signer: org, lanes: lanes.map(l => l.type), deps: cfg.deps.map(d => ccc.CellDep.from(d)), onEvent: (k, d) => { if (k === 'trouble' || k === 'resync') console.log('    ', k, d.why) } }).start()
  const settle = async list => { const t0 = Date.now(); while (list.some(x => x.state === 'waiting' || x.state === 'sent') && Date.now() - t0 < 900000) await sleep(1000); return Math.round((Date.now() - t0) / 1000) }
  await settle(lanes.map((_, lane) => g.submit({ kind: 'create', lane, salt, max: 1000, terms: S.TERMS, data: B(JSON.stringify({ name: 'Muita gente', kind: 'badge' })) })))
  const given = folk.map((p, i) => g.submit({ kind: 'issue', lane: i % 2, id: eid, to: p.owner, content: H(S.u32(i)) })); let sec = await settle(given); say(given.every(x => x.state === 'done'), `${N} badges given in ${new Set(given.map(x => x.tx)).size} transactions, ${sec} s`)
  const at = new Map(); for (const [lane, l] of lanes.entries()) for (const b of (await l.load()).view.badges.values()) if (hex(b.id) === hex(eid)) at.set(hex(b.owner), { ...b, lane })
  const give = async (i, by, to) => { const b = at.get(hex(folk[i].owner)); return { kind: 'transfer', lane: b.lane, id: b.id, number: b.number, seq: b.seq, to, auth: await folk[by].sign(S.text(lanes[b.lane].id, 'transfer', b, S.lines.transfer(to))) } }
  const bad = [], fine = []; for (let i = 0; i < N; i++) { if (i < 4) bad.push(g.submit(await give(i, i + 1, BOT))); fine.push(g.submit(await give(i, i, folk[(i + 7) % N].owner))) }
  sec = await settle([...fine, ...bad]); await g.stop(); const txs = new Set(fine.map(x => x.tx)).size
  say(fine.every(x => x.state === 'done') && bad.every(x => x.state === 'refused'), `${fine.filter(x => x.state === 'done').length} of ${N} transfers signed by people with no CKB, ${txs} transactions, ${sec} s; ${bad.filter(x => x.state === 'refused').length} of 4 forged ones refused: ${bad[0].why}`)
  let right = 0; for (const l of lanes) for (const b of (await l.load()).view.badges.values()) if (hex(b.id) === hex(eid)) { const i = folk.findIndex(p => hex(at.get(hex(p.owner)).id) === hex(b.id) && at.get(hex(p.owner)).lane === lanes.indexOf(l) && at.get(hex(p.owner)).number === b.number); if (hex(b.owner) === hex(folk[(i + 7) % N].owner) && b.seq === 1) right++ }
  if (say(right === N, `${right} of ${N} badges are with the right person, read from the chain`) && !failed) { log.gathered = { people: N, transactions: txs, seconds: sec, feesCKB: Number(g.stats.fees) / 1e8, issueTransactions: new Set(given.map(x => x.tx)).size }; save() }
}
for (const [n, l] of [['main', s], ['T', t]]) { const f = await new Live(client, l.type, cfg.deps).load(); say(hex(f.view.tree.root()) === hex((await l.load()).view.tree.root()), `shard ${n}: a reader from nothing gets the chain's tree, ${f.view.txs} transactions`) }
console.log('failed', failed); process.exit(failed ? 1 : 0)
