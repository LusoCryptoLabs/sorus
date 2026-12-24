// The shard on a throwaway local node (offckb), never on testnet or mainnet: every
// new rule with an honest and a refused transaction, then two studies with numbers: many people at
// once, and pictures.
//   offckb node   (in another shell)      node devnet/shard/cycle.mjs
import { readFileSync, writeFileSync } from 'node:fs'
import { execSync } from 'node:child_process'
import { ccc } from '@ckb-ccc/core'
import { cccA } from '@ckb-ccc/core/advanced'
import { p256 } from '@noble/curves/nist.js'
import { sha256 } from '@noble/hashes/sha2.js'
import * as S from './shard.mjs'

const { act, hex, bytes, ZERO, H } = S, CKB = 100000000n, here = p => new URL(p, import.meta.url), RPC = 'http://127.0.0.1:8114'
const sys = JSON.parse((execSync('offckb system-scripts --export-style ccc -o sys-devnet.json', { cwd: here('..') }), readFileSync(here('../sys-devnet.json'), 'utf8'))), dev = sys.devnet ?? sys
const keys = [...execSync('offckb accounts', { encoding: 'utf8' }).matchAll(/privkey: (0x[0-9a-f]{64})/g)].map(m => m[1])
const client = new ccc.ClientPublicTestnet({ url: RPC, scripts: { ...cccA.TESTNET_SCRIPTS, Secp256k1Blake160: dev.secp256k1_blake160_sighash_all.script } })
if ((await rpc('get_blockchain_info')).chain !== 'offckb' && !/dev/.test((await rpc('get_blockchain_info')).chain)) throw new Error('this is not a local dev chain')
const all = keys.map(k => new ccc.SignerCkbPrivateKey(client, k)), [platform, org, ana, joao, maria] = all
const lockOf = async s => (await s.getRecommendedAddressObj()).script, idOf = async s => bytes((await lockOf(s)).hash())
const [ORG, ANA, JOAO, MARIA] = await Promise.all([org, ana, joao, maria].map(idOf)), sleep = ms => new Promise(r => setTimeout(r, ms))
async function rpc(method, params = []) { const j = await (await fetch(RPC, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ id: 1, jsonrpc: '2.0', method, params }) })).json(); if (j.error) throw new Error(j.error.message); return j.result }
const tip = async () => Number(await client.getTip()), log = { steps: [], study: {} }
let failed = 0
const say = (ok, m) => { if (!ok) failed++; console.log(ok ? 'ok  ' : 'FAIL', m); log.steps.push((ok ? '' : 'FAIL ') + m) }

async function deploy(path) { const bin = readFileSync(here(path)), tx = ccc.Transaction.from({ outputs: [{ lock: await lockOf(platform) }], outputsData: [bin] }); await tx.completeInputsByCapacity(platform); await tx.completeFeeBy(platform, 1000n); const h = await platform.sendTransaction(tx); await client.waitTransaction(h, 0, 60000); return { dep: { outPoint: { txHash: h, index: 0 }, depType: 'code' }, codeHash: ccc.hashCkb(bin), ckb: ccc.fixedPointToString(tx.outputs[0].capacity) } }
const code = await deploy('../../bin/final/badge-shard'), guard = await deploy('../../bin/final/badge-guard')
const deps = [code, guard, await deploy('../../contracts/tests/deps/ckb-auth.bin'), await deploy('../../contracts/tests/deps/auth_libecc.bin')].map(d => d.dep)
log.codeCKB = { type: code.ckb, guard: guard.ckb }
const lock = ccc.Script.from({ codeHash: guard.codeHash, hashType: 'data2', args: '0x' })
/** A new shard cell. */
async function shard(payer = platform) {
  const tx = ccc.Transaction.from({ outputs: [{ lock, type: { codeHash: code.codeHash, hashType: 'data2', args: '0x' + '00'.repeat(64) } }], outputsData: [S.cellData(ZERO, 0)] })
  await tx.completeInputsAtLeastOne(payer); await tx.completeInputsByCapacity(payer); tx.outputs[0].type.args = ccc.hashTypeId(tx.inputs[0], 0) + guard.codeHash.slice(2); tx.addCellDeps(...deps); await tx.completeFeeBy(payer, 1000n)
  const h = await payer.sendTransaction(tx); await client.waitTransaction(h, 0, 60000)
  return { type: tx.outputs[0].type, id: bytes(tx.outputs[0].type.hash()), cap: tx.outputs[0].capacity, out: { txHash: h, index: 0 }, born: await tip(), heat: 0, state: new S.State() }
}
/** Builds an update of shard `s`. o: { pay: [[lock, amount, tokenType]], headers, bornHeader, firstDeps, files, chained } */
async function build(s, signer, acts, o = {}) {
  const b = S.batch([acts].flat()), state = s.state.copy(), { proof, root } = S.step(state, b.changes)
  const rest = o.chained ? 0 : Math.max(1, Math.min(await tip() - s.born, 100)), { heat, toll } = S.heatAfter(s.heat, rest)
  const tx = ccc.Transaction.from({ inputs: [{ previousOutput: s.out, since: rest ? 0x80n << 56n | BigInt(rest) : 0n, cellOutput: { lock, type: s.type, capacity: s.cap }, outputData: S.cellData(ZERO, 0) }], outputs: [{ lock, type: s.type, capacity: s.cap + toll }], outputsData: [S.cellData(root, heat)], headerDeps: o.headers ?? [] })
  for (const [l, amount, type] of o.pay ?? []) type ? tx.addOutput({ lock: l, type, capacity: 145n * CKB }, hex(S.u128(amount))) : tx.addOutput({ lock: l, capacity: amount })
  tx.addCellDeps(...(o.firstDeps ?? []), ...deps); tx.setWitnessArgsAt(0, ccc.WitnessArgs.from({ outputType: hex(ccc.bytesConcat(b.fields, proof)) }))
  await o.prepare?.(tx)
  const room = o.files?.reduce((n, f) => n + f.length + 4, 0) ?? 0 // witnesses added after the fee is set are paid here
  await tx.completeFeeBy(signer, 1000n + (room ? BigInt(Math.ceil(room * 1000 / 1500)) : 0n) * 0n); let signedTx = tx
  if (o.files) { // the files go after the witnesses of the inputs, and the signature covers them
    while (tx.witnesses.length < tx.inputs.length) tx.witnesses.push('0x'); for (const f of o.files) tx.witnesses.push(hex(f))
    const change = tx.outputs.at(-1); change.capacity -= BigInt(room + 200)
  }
  signedTx = await signer.signTransaction(tx)
  return { tx: signedTx, done: h => { s.state = state; s.out = { txHash: h, index: 0 }; s.cap += toll; s.heat = heat }, heat, toll }
}
const codeOf = e => String(e.message ?? e).match(/error code (-?\d+)|BySize(Limit)/)?.slice(1).map(x => (x === 'Limit' ? 'SizeLimit' : x)).find(Boolean) ?? String(e.message ?? e).slice(0, 160)
async function run(name, s, signer, acts, o = {}) {
  try {
    const b = await build(s, signer, acts, o), h = await client.sendTransaction(b.tx)
    await client.waitTransaction(h, 0, 60000); b.done(h); s.born = await tip()
    const fee = await b.tx.getFee(client), size = b.tx.toBytes().length + 4, cycles = Number((await rpc('get_transaction', [h])).cycles ?? 0)
    say(!o.expect, `${name}: ${size} bytes, ${Number(fee) / 1e8} CKB, ${(cycles / 1e6).toFixed(1)}M cycles`); return { h, size, fee: Number(fee) / 1e8, cycles, tx: b.tx }
  } catch (e) { say(o.expect !== undefined && codeOf(e) === String(o.expect), `${name}: refused ${codeOf(e)}${o.expect !== undefined ? '' : ', expected to pass'}`); return null }
}

// ---- people who are keys ----
const zoe = new ccc.SignerCkbPrivateKey(client, '0x' + '61'.repeat(32)), zh = bytes(ccc.hashCkb(zoe.publicKey)).slice(0, 20), ZOE = S.keyOwner(zh, 0)
const pk = new Uint8Array(32).fill(0x62), pub = p256.getPublicKey(pk, false).slice(1), PIA = S.keyOwner(bytes(ccc.hashCkb(pub)).slice(0, 20), 1)
const byKey = async (t, until = 0, k = zoe, h = zh) => S.signed(0, until, ccc.bytesConcat(h, (await k.signMessage(t)).signature))
function byPass(t, until = 0) { const ad = ccc.bytesConcat(sha256(Buffer.from('localhost')), [5], [0, 0, 0, 1]), cd = Buffer.from(JSON.stringify({ type: 'webauthn.get', challenge: Buffer.from(t).toString('base64url'), origin: 'http://localhost', crossOrigin: false })); return S.signed(1, until, ccc.bytesConcat(bytes(ccc.hashCkb(pub)).slice(0, 20), S.u16(ad.length), ad, S.u16(cd.length), cd, pub, p256.sign(sha256(ccc.bytesConcat(ad, sha256(cd))), pk, { prehash: false }))) }
const C = n => new Uint8Array(32).fill(n), headerOf = async n => { const h = await client.getHeaderByNumber(n); return { hash: h.hash, t: Math.floor(Number(h.timestamp) / 1000) } }
const bornHeader = s => client.getTransaction(s.out.txHash).then(async r => { const h = await client.getHeaderByHash(r.blockHash); return { hash: h.hash, t: Math.floor(Number(h.timestamp) / 1000) } })

if (!process.env.ONLY) {
  const s = await shard(); say(true, `shard cell: ${ccc.fixedPointToString(s.cap)} CKB; code cells: type ${code.ckb}, guard ${guard.ckb} CKB`)
  const a = act.create(ORG, C(1), 100, { ...S.TERMS, royalty: 500 }, Buffer.from('{"name":"Free"}')), b = act.create(ORG, C(2), 100, { ...S.TERMS, bound: true }, Buffer.from('{"name":"Bound"}')); let F = a.event, N = b.event
  await run('create two events, one with a 5% royalty and one bound', s, org, [a, b])
  await run('issue to people, a key and a passkey', s, org, [act.issue(F, [ANA, ZOE, PIA, ANA].map((to, i) => ({ to, content: C(i + 1) }))), act.issue(N, [{ to: ZOE, content: C(9) }])]); F = { ...F, issued: 4 }; N = { ...N, issued: 1 }
  const mk = (e, number, owner) => ({ id: e.id, number, content: C(e === N ? 9 : number), seq: 0, owner, rules: S.rulesOf(e.terms) }); let [f1, f2, f3, f4] = [ANA, ZOE, PIA, ANA].map((o, i) => mk(F, i + 1, o)), n1 = mk(N, 1, ZOE)
  await run('a bound badge given away', s, maria, act.transfer(n1, ANA, await byKey(S.text(s.id, 'transfer', n1, S.lines.transfer(ANA)))), { expect: 45 })
  // time limit, held against the block of the shard's last update
  let h = await bornHeader(s); const late = h.t - 5, soon = h.t + 100000
  await run('a text whose time has passed', s, maria, act.transfer(f2, ANA, await byKey(S.text(s.id, 'transfer', f2, S.lines.transfer(ANA), late), late)), { headers: [h.hash], expect: 44 })
  await run('the same without the header', s, maria, act.transfer(f2, ANA, await byKey(S.text(s.id, 'transfer', f2, S.lines.transfer(ANA), soon), soon)), { expect: 48 })
  await run('a text still in time, with no CKB of its owner', s, maria, act.transfer(f2, ANA, await byKey(S.text(s.id, 'transfer', f2, S.lines.transfer(ANA), soon), soon)), { headers: [h.hash] }); f2 = S.moved(f2, ANA)
  await run('ana gives it back', s, ana, act.transfer(f2, ZOE)); f2 = S.moved(f2, ZOE)
  // a swap of a key and a passkey, sent by maria
  const sw = async () => act.swap(f2, f3, await byKey(S.text(s.id, 'swap', f2, S.lines.swap(f3))), byPass(S.text(s.id, 'swap', f3, S.lines.swap(f2))))
  await run('a swap with only one signature', s, maria, act.swap(f2, f3, await byKey(S.text(s.id, 'swap', f2, S.lines.swap(f3))), S.ACTOR), { expect: 21 })
  await run('a swap between a key and a passkey', s, maria, await sw());[f2, f3] = [S.moved(f2, PIA), S.moved(f3, ZOE)]
  // sales: to one buyer, falling price, royalty
  const only = S.fixed(ANA, 2000n * CKB, { only: JOAO }); await run('ana lists for joao only', s, ana, act.list(f1, only)); f1 = S.moved(f1, ANA, only)
  const split = [[await lockOf(ana), 1900n * CKB], [await lockOf(org), 100n * CKB]]
  await run('maria tries to buy it', s, maria, act.fill(MARIA, f1, { event: F }), { pay: split, expect: 47 })
  await run('joao buys without the royalty', s, joao, act.fill(JOAO, f1, { event: F }), { pay: [[await lockOf(ana), 2000n * CKB], [await lockOf(org), 99n * CKB]], expect: 27 })
  await run('joao buys, 95% to ana and 5% to the organizer', s, joao, act.fill(JOAO, f1, { event: F }), { pay: split }); f1 = S.moved(f1, JOAO)
  h = await bornHeader(s); const fall = { ...S.fixed(ANA, 1n), start: 4000n * CKB, end: 2000n * CKB, t0: h.t - 1000, t1: h.t - 10 }
  await run('ana lists number 4 with a price that falls', s, ana, act.list(f4, fall)); f4 = S.moved(f4, ANA, fall)
  const mid = { ...h }, p = S.priceAt(fall, mid.t), part = p * 500n / 10000n
  await run('the falling price, 1 shannon short', s, joao, act.fill(JOAO, f4, { event: F }), { headers: [mid.hash], pay: [[await lockOf(ana), p - part - 1n], [await lockOf(org), part]], expect: 27 })
  await run(`the falling price at its floor (${p / CKB} CKB)`, s, joao, act.fill(JOAO, f4, { event: F }), { headers: [mid.hash], pay: [[await lockOf(ana), p - part], [await lockOf(org), part]] }); f4 = S.moved(f4, JOAO)
  // the organizer's powers, an issuer, a hand over, a claim and a purchase paid by someone else
  const pc = act.create(ORG, C(6), 100, { ...S.TERMS, open: true, revocable: true, recoverable: true, mutable: true }, Buffer.from('{"name":"Powers"}'), ANA); let P = pc.event
  await run('an open event with every power, whose issuer is ana', s, org, pc)
  const two = e => act.issue(e, [1, 2].map(n => ({ to: ZOE, content: C(n) })))
  await run('maria issues in it', s, maria, two(P), { expect: 58 }); await run('ana issues in it', s, ana, two(P)); P = { ...P, issued: 2 }
  let [q1, q2] = [1, 2].map(n => ({ id: P.id, number: n, content: C(n), seq: 0, owner: ZOE, rules: S.rulesOf(P.terms) }))
  await run('maria claims number 3 for a passkey that has no cell', s, maria, act.mint(PIA, P, C(0), [], 0)); P = { ...P, issued: 3 }
  let q3 = { ...q1, number: 3, content: C(0), owner: PIA }; await run('the passkey gives it to joao, sent by maria', s, maria, act.transfer(q3, JOAO, byPass(S.text(s.id, 'transfer', q3, S.lines.transfer(JOAO))))); q3 = S.moved(q3, JOAO)
  const early = await byKey(S.text(s.id, 'transfer', q1, S.lines.transfer(MARIA)))
  await run('the issuer revokes', s, ana, act.revoke(q2, P), { expect: 58 })
  await run('the organizer revokes a badge whose event gave no such power', s, org, act.revoke(f4, F), { expect: 59 })
  await run('the organizer revokes number 2', s, org, act.revoke(q2, P)); await run('its owner moves it after that', s, maria, act.transfer(q2, ANA, await byKey(S.text(s.id, 'transfer', q2, S.lines.transfer(ANA)))), { expect: 21 })
  const am = act.amend(q1, JOAO, C(7), P); await run('the organizer gives number 1 another owner and content', s, org, am)
  await run('a text the old owner signed before', s, maria, act.transfer(q1, MARIA, early), { expect: 21 }); q1 = am.badge
  await run('joao moves it on', s, joao, act.transfer(q1, ANA)); q1 = S.moved(q1, ANA)
  const ho = act.handOver(P, MARIA, ZERO, 1); await run('a hand over that shows no cell of maria', s, org, ho, { expect: 27 })
  await run('the event is handed over to maria', s, org, ho, { pay: [[await lockOf(maria), 100n * CKB]] }); P = ho.event
  await run('the first organizer amends after that', s, org, act.amend(q1, ANA, C(8), P), { expect: 58 }); await run('the first issuer issues after that', s, ana, two(P), { expect: 58 })
  await run('maria amends', s, maria, act.amend(q1, ANA, C(8), P))
  const gift = S.fixed(JOAO, 1000n * CKB); await run('joao lists number 4', s, joao, act.list(f4, gift)); f4 = S.moved(f4, JOAO, gift)
  await run('maria pays for it and the passkey receives it', s, maria, act.fill(PIA, f4, { event: F }), { pay: [[await lockOf(joao), 950n * CKB], [await lockOf(org), 50n * CKB]] }); f4 = S.moved(f4, PIA)
  // a sale in a token (xUDT issued by maria)
  const x = dev.xudt?.script ?? dev.XUdt?.script
  if (x) {
    const token = ccc.Script.from({ codeHash: x.codeHash, hashType: x.hashType, args: (await lockOf(maria)).hash() }), xd = x.cellDeps.map(d => d.cellDep ?? d)
    const m = ccc.Transaction.from({ outputs: [{ lock: await lockOf(joao), type: token, capacity: 145n * CKB }], outputsData: [hex(S.u128(1000))] }); m.addCellDeps(...xd); await m.completeInputsByCapacity(maria); await m.completeFeeBy(maria, 1000n); const mh = await maria.sendTransaction(m); await client.waitTransaction(mh, 0, 60000)
    const inTok = S.fixed(JOAO, 600n, { currency: bytes(token.hash()) }); await run('joao lists number 1 for 600 of a token', s, joao, act.list(f1, inTok)); f1 = S.moved(f1, JOAO, inTok)
    // joao buys from himself to use his tokens: 570 to the seller, 30 to the organizer, 400 back
    const give = async (a, b) => ({ pay: [[await lockOf(joao), a, token], [await lockOf(org), b, token], [await lockOf(joao), 1000n - a - b, token]], prepare: tx => { tx.addCellDeps(...xd); tx.addInput({ previousOutput: { txHash: mh, index: 0 } }) } })
    await run('paid 1 token short', s, joao, act.fill(JOAO, f1, { event: F }), { ...await give(569n, 30n), expect: 27 })
    await run('paid in the token, with the royalty in the token', s, joao, act.fill(JOAO, f1, { event: F }), await give(570n, 30n)); f1 = S.moved(f1, JOAO)
  } else say(true, 'no xUDT on this node: the token sale was left to the CKB-VM tests')
  // moving to another shard
  const t = await shard(); await run('the organizer exports the event', s, org, act.exportEvent(F, t.id)); await run('joao exports number 1', s, joao, act.export(f1, t.id))
  const old = { ...F }, dep = () => ({ firstDeps: [{ outPoint: s.out, depType: 'code' }] })
  await run('someone else imports the event', t, ana, act.importEvent({ ...old, organizer: ANA }, s.id, 0, s.state.tree.proof([S.eventKey(F.id)])), { ...dep(), expect: 49 })
  const imp = act.importEvent(old, s.id, 0, s.state.tree.proof([S.eventKey(F.id)])); await run('the organizer imports it in the new shard', t, org, imp, dep()); const F2 = imp.event
  await run('the badge claimed by another', t, maria, act.importBadge(F2, { ...f1, owner: MARIA }, [], 0, s.state.tree.proof([S.badgeKey(F.id, 1)])), { ...dep(), expect: 49 })
  const ib = act.importBadge(F2, f1, [], 0, s.state.tree.proof([S.badgeKey(F.id, 1)])); await run('the badge arrives, sent by maria', t, maria, ib, dep())
  await run('joao moves it in the new shard', t, joao, act.transfer(ib.badge, ANA))
}

// ---- study 1: many people at once ----
if (process.env.ONLY !== 'pictures') {
  const block = async h => Number((await client.getTransaction(h)).blockNumber), st = (log.study.many = {}), folk = all.slice(4, 14)
  const s = await shard(), a = act.create(ORG, C(3), 100000, S.TERMS, Buffer.from('{}')); let e = a.event; await run('study: an event', s, org, a)
  await run('study: 32 badges', s, org, act.issue(e, Array.from({ length: 32 }, () => ({ to: ZOE, content: C(1) })))); e = { ...e, issued: 32 }
  // ten people, each alone, against the same cell at the same moment
  let got = 0, why = ''; const each = []; for (const [i, p] of folk.entries()) each.push(await build(s, p, act.transfer({ id: e.id, number: i + 1, content: C(1), seq: 0, owner: ZOE, rules: { bound: false, royalty: 0 } }, ANA, await byKey(S.text(s.id, 'transfer', { id: e.id, number: i + 1, seq: 0 }, S.lines.transfer(ANA))))))
  let win; for (const b of each) try { const h = await client.sendTransaction(b.tx); win ??= [b, h]; got++ } catch (x) { why = String(x.message).match(/[A-Z][A-Za-z]+(?=[:(])/g)?.slice(-1)[0] ?? 'refused' }
  await client.waitTransaction(win[1], 0, 60000); win[0].done(win[1]); s.born = await tip(); st.alone = { sent: 10, accepted: got, others: why }; say(got === 1, `ten people alone on one cell: ${got} got in, the others: ${why}`)
  // the same people through someone who gathers their signed texts
  const mine = Array.from({ length: 31 }, (_, i) => i + 2), acts = []; for (const n of mine) { const b = { id: e.id, number: n, content: C(1), seq: 0, owner: ZOE, rules: { bound: false, royalty: 0 } }; acts.push(act.transfer(b, ANA, await byKey(S.text(s.id, 'transfer', b, S.lines.transfer(ANA))))) }
  const g = await run('31 signed transfers gathered in one transaction', s, maria, acts); st.gathered = { moves: 31, bytes: g.size, fee: g.fee, Mcycles: g.cycles / 1e6 }
  // updates one after another without waiting for a block
  const chain = [], n0 = await tip(); let heatEnd; try { for (let i = 0; i < 12; i++) { const b = await build(s, org, act.issue(e, Array.from({ length: 32 }, () => ({ to: ZOE, content: C(1) }))), { chained: i > 0 }); const h = await client.sendTransaction(b.tx); b.done(h); e = { ...e, issued: e.issued + 32 }; chain.push(h); heatEnd = b.heat } } catch (x) { st.chainStop = String(x.message).slice(0, 200) }
  for (const h of chain) await client.waitTransaction(h, 0, 60000); s.born = await tip(); const at = {}; for (const h of chain) { const b = await block(h); at[b] = (at[b] ?? 0) + 1 }
  st.chained = { updates: chain.length, badges: chain.length * 32, blocks: at, heat: heatEnd }; say(chain.length >= 10, `${chain.length} updates in a row without waiting: ${chain.length * 32} badges, updates per block ${JSON.stringify(at)}, heat ${heatEnd}`)
  // lanes: the same collection in several cells
  const L = 8, lanes = []; for (let i = 0; i < L; i++) lanes.push(await shard(all[4 + i]))
  const evs = lanes.map(() => act.create(ORG, C(4), 1000, S.TERMS, Buffer.from('{"lanes":8}'))); for (const [i, l] of lanes.entries()) { const b = await build(l, org, evs[i]); const h = await client.sendTransaction(b.tx); await client.waitTransaction(h, 0, 60000); b.done(h); l.born = await tip() }
  const bs = []; for (const [i, l] of lanes.entries()) { l.ev = evs[i].event; bs.push([l, await build(l, org, act.issue(l.ev, Array.from({ length: 32 }, () => ({ to: ZOE, content: C(1) }))))]) ; const h = await client.sendTransaction(bs[i][1].tx); await client.waitTransaction(h, 0, 60000); bs[i][1].done(h); l.born = await tip() }
  const tx = []; for (const [i, l] of lanes.entries()) { const ac = []; for (let n = 1; n <= 32; n++) { const b = { id: l.ev.id, number: n, content: C(1), seq: 0, owner: ZOE, rules: { bound: false, royalty: 0 } }; ac.push(act.transfer(b, ANA, await byKey(S.text(l.id, 'transfer', b, S.lines.transfer(ANA))))) } tx.push(await build(l, all[4 + i], ac)) }
  const hs = await Promise.all(tx.map(b => client.sendTransaction(b.tx))); for (const h of hs) await client.waitTransaction(h, 0, 60000); const blocks = {}; for (const h of hs) { const b = await block(h); blocks[b] = (blocks[b] ?? 0) + 32 }
  st.lanes = { lanes: L, moves: 32 * L, blocks, ckb: Number(lanes.reduce((n, l) => n + l.cap, 0n)) / 1e8 }; say(Math.max(...Object.values(blocks)) >= 64, `${L} lanes: ${32 * L} signed transfers, per block ${JSON.stringify(blocks)}, ${st.lanes.ckb} CKB in cells`)
}
// ---- study 2: pictures ----
if (process.env.ONLY !== 'many') {
  const st = (log.study.pictures = []), s = await shard(), a = act.create(ORG, C(5), 1000, S.TERMS, Buffer.from('{}')); let e = a.event; await run('study: an event for pictures', s, org, a)
  for (const kb of [5, 50, 200, 450]) {
    const data = Buffer.alloc(kb * 1024); for (let i = 0; i < data.length; i++) data[i] = (i * 2654435761 >>> 13) & 255
    const file = S.fileOf('image/webp', data), r = await run(`a badge with a picture of ${kb} KB inside its transaction`, s, org, act.issue(e, [{ to: ZOE, content: S.fileContent(file) }]), { files: S.filePieces(file) }); if (!r) continue; e = { ...e, issued: e.issued + 1 }
    const back = S.readFile((await client.getTransactionNoCache(r.h)).transaction.witnesses, S.fileContent(file)); say(back?.mime === 'image/webp' && data.equals(back.data), `  read back from the chain and it is the one hashed in the badge`); st.push({ kb, bytes: r.size, fee: r.fee })
  }
  const file = S.fileOf('image/webp', Buffer.alloc(520 * 1024)); await run('a picture of 520 KB, over the size a node takes', s, org, act.issue(e, [{ to: ZOE, content: S.fileContent(file) }]), { files: S.filePieces(file), expect: 'SizeLimit' })
}
writeFileSync(here(`./devnet-cycle${process.env.ONLY ? '-' + process.env.ONLY : ''}.json`), JSON.stringify(log, null, 1) + '\n'); console.log('failed', failed); process.exit(failed ? 1 : 0)
