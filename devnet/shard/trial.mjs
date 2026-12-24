// The shard on testnet, with real transactions (faucet CKB): makes the site's events, gives the
// badges of the first shard to the same owners, and uses each action once. What must be refused
// is signed and run by a node (estimate_cycles), and never sent. Sends nothing without SEND=1.
//   node shard/trial.mjs            the first step, checked and not sent
//   SEND=1 node shard/trial.mjs     goes on from the step where the last run stopped
import { readFileSync, writeFileSync, existsSync } from 'node:fs'
import { ccc } from '@ckb-ccc/core'
import { p256 } from '@noble/curves/nist.js'
import { sha256 } from '@noble/hashes/sha2.js'
import * as S from './shard.mjs'
import { siteEvents, pebbles } from './site-events.mjs'
import { Live, toTx, payments, passkeyFields } from './live.mjs'

const { act, hex, bytes, ZERO } = S, CKB = 100000000n, SEND = process.env.SEND === '1', here = p => new URL(p, import.meta.url), LOG = here('./testnet-trial.json')
const cfg = JSON.parse(readFileSync(here('./testnet-v3.json'), 'utf8')), client = new ccc.ClientPublicTestnet({ url: 'https://testnet.ckb.dev/' })
if (client.addressPrefix !== 'ckt') throw new Error('testnet only')
const signer = f => new ccc.SignerCkbPrivateKey(client, readFileSync(process.env.KEYS + '/' + f, 'utf8').trim()), org = signer('pulse-badge-testnet.key'), bot = signer('badge-bot-testnet.key')
const lockOf = async s => (await s.getRecommendedAddressObj()).script, orgLock = await lockOf(org), botLock = await lockOf(bot), ORG = bytes(orgLock.hash()), BOT = bytes(botLock.hash())
const HIS = bytes('0x9a83ba6e49231f150231b968783994eb46ca84c5c6efba9875a107c6a48040e9') // the wallet that held Pebbles 2 in the first shard
const live = new Live(client, cfg.shard, cfg.deps), C = n => bytes('0x' + n.toString(16).padStart(2, '0').repeat(32))

// two people with no CKB: a key and a passkey, throwaway
const zoe = new ccc.SignerCkbPrivateKey(client, '0x' + '61'.repeat(32)), zh = bytes(ccc.hashCkb(zoe.publicKey)).slice(0, 20), ZOE = S.keyOwner(zh, 0)
const pk = new Uint8Array(32).fill(0x62), pub = p256.getPublicKey(pk, false).slice(1), PIA = S.keyOwner(bytes(ccc.hashCkb(pub)).slice(0, 20), 1)
const byKey = async (t, until = 0) => S.signed(0, until, ccc.bytesConcat(zh, (await zoe.signMessage(t)).signature))
function byPass(t, until = 0) { const ad = ccc.bytesConcat(sha256(Buffer.from('localhost')), [5], [0, 0, 0, 1]), cd = Buffer.from(JSON.stringify({ type: 'webauthn.get', challenge: Buffer.from(t).toString('base64url'), origin: 'http://localhost', crossOrigin: false })); return passkeyFields({ publicKey: hex(pub), message: hex(ccc.bytesConcat(ad, cd)), signature: hex(p256.sign(sha256(ccc.bytesConcat(ad, sha256(cd))), pk, { prehash: false })) }, until, p256).fields }

const make = siteEvents(ORG)
const log = existsSync(LOG) ? JSON.parse(readFileSync(LOG, 'utf8')) : { sent: [], refused: [] }; let failed = 0
const say = (ok, m) => { if (!ok) failed++; console.log(ok ? 'ok  ' : 'FAIL', m) }
async function signed(r, who, acts, o) { const tx = toTx(await live.prepare(r, acts, o)); await tx.completeFeeBy(who); return who.signTransaction(tx) }
let left = SEND ? Infinity : 1
const quit = async () => { console.log(`${SEND ? '' : 'dry run, nothing sent. '}failed ${failed}`); process.exit(failed ? 1 : 0) }
/** One real transaction. `now` makes the actions from the state as it is. */
async function step(name, who, now) {
  if (log.sent.some(x => x.name === name)) return
  if (!left--) return quit()
  const r = await live.load(), { acts, ...o } = await now(r), tx = await signed(r, who, acts, o), cycles = Number(await client.estimateCycles(tx)), fee = await tx.getFee(client)
  if (!SEND) { console.log(`${name}: a node ran it, ${cycles} cycles, fee ${Number(fee) / 1e8} CKB`); return }
  const h = await client.sendTransaction(tx); await client.waitTransaction(h, 1, 600000)
  let n; for (let i = 0; i < 60; i++) { n = await live.load(); if (n.tip === h) break; await new Promise(k => setTimeout(k, 1000)) }
  say(n.tip === h, `${name}: ${h}, ${cycles} cycles, fee ${Number(fee) / 1e8} CKB, the reader's tree is the chain's`)
  log.sent.push({ name, tx: h, cycles, bytes: tx.toBytes().length + 4, feeCKB: Number(fee) / 1e8 }); writeFileSync(LOG, JSON.stringify(log, null, 1) + '\n')
}
/** A transaction that must stop with `code`, run by the node and not sent. */
async function refuse(name, code, who, now) {
  if (log.refused.some(x => x.name === name)) return
  const r = await live.load(), { acts, ...o } = await now(r); let got
  try { await client.estimateCycles(await signed(r, who, acts, o)); got = 'accepted' } catch (e) { got = Number(String(e.message).match(/error code (-?\d+)/)?.[1]) || String(e.message).slice(0, 200) }
  say(got === code, `refused, ${name}: ${got}`); if (got === code) { log.refused.push({ name, code }); if (SEND) writeFileSync(LOG, JSON.stringify(log, null, 1) + '\n') }
}
const ev = (r, k) => r.view.events.get(hex(make[k].event.id)), b = (r, k, n) => r.view.badge(make[k].event.id, n), T = (kind, x, l, until) => S.text(live.id, kind, x, l, until)

await step('create the four events', org, () => ({ acts: Object.values(make) }))
await step('issue: the badges of the first shard to the same owners, and the trial ones', org, r => ({ acts: [
  act.issue(ev(r, 'porto'), [ZOE, PIA, BOT, BOT, BOT].map((to, i) => ({ to, content: C(i + 1) }))),
  act.issue(ev(r, 'pebbles'), [BOT, HIS].map((to, i) => ({ to, content: C(0x11 + i), path: pebbles.proofs[i] }))),
  act.issue(ev(r, 'oficina'), [BOT, HIS].map((to, i) => ({ to, content: C(0x21 + i) }))), act.issue(ev(r, 'gravuras'), [{ to: BOT, content: C(0x31) }]) ] }))

const soon = r => r.header.t + 86400, give = async (r, until, o) => ({ acts: act.transfer(b(r, 'porto', 1), BOT, await byKey(T('transfer', b(r, 'porto', 1), S.lines.transfer(BOT), until), until)), ...o })
await refuse('a bound badge given away', 45, bot, r => ({ acts: act.transfer(b(r, 'oficina', 1), ORG) }))
await refuse('a content that is not in the collection', 34, bot, r => ({ acts: act.mint(BOT, ev(r, 'pebbles'), C(0x77), pebbles.proofs[2], 1), pay: [{ lock: orgLock, amount: 100n * CKB }] }))
await refuse('someone else moves the badge of a key', 21, bot, r => ({ acts: act.transfer(b(r, 'porto', 1), BOT) }))
await refuse('a text whose time has passed', 44, bot, r => give(r, r.header.t - 5, { timed: true }))
await refuse('a text with a time and no block to hold it against', 48, bot, r => give(r, soon(r)))
await refuse('a swap with one signature', 21, bot, async r => { const [x, y] = [b(r, 'porto', 1), b(r, 'porto', 2)]; return { acts: act.swap(x, y, await byKey(T('swap', x, S.lines.swap(y)))) } })
await step('a key and a passkey with no CKB swap badges, sent by the bot', bot, async r => { const [x, y] = [b(r, 'porto', 1), b(r, 'porto', 2)]; return { acts: act.swap(x, y, await byKey(T('swap', x, S.lines.swap(y))), byPass(T('swap', y, S.lines.swap(x)))) } })
await step('the passkey gives number 1 and the key number 2 to the bot, each with a time limit', bot, async r => { const u = soon(r), [x, y] = [b(r, 'porto', 1), b(r, 'porto', 2)], l = S.lines.transfer(BOT); return { timed: true, acts: [act.transfer(x, BOT, byPass(T('transfer', x, l, u), u)), act.transfer(y, BOT, await byKey(T('transfer', y, l, u), u))] } })
await step('burn two, as in the first shard', bot, r => ({ acts: [act.burn(b(r, 'porto', 4)), act.burn(b(r, 'pebbles', 1))] }))
await refuse('a burned badge moves', 21, bot, r => ({ acts: act.transfer({ ...b(r, 'porto', 4) }, ORG) }))
const mint = (r, amount) => ({ acts: act.mint(BOT, ev(r, 'pebbles'), C(0x13), pebbles.proofs[2], 1), pay: [{ lock: orgLock, amount }] })
await refuse('a mint 1 shannon short', 27, bot, r => mint(r, 100n * CKB - 1n)); await step('anyone mints Pebbles 3 for 100 CKB', bot, r => mint(r, 100n * CKB))
const sale = r => log.sale ? { ...S.fixed(BOT, 0n), only: ORG, start: 1600n * CKB, end: 1300n * CKB, t0: log.sale[0], t1: log.sale[1] } : null
if (!log.sale) { log.sale = [Math.floor(Date.now() / 1000) - 600, Math.floor(Date.now() / 1000) + 1800] }
await step('list Gravuras 1 to one buyer, at a price that falls', bot, r => ({ acts: act.list(b(r, 'gravuras', 1), sale(r)) }))
const buy = (r, buyer, less = 0n, short = 0n) => { const s = sale(r), p = S.priceAt(s, r.header.t), pay = payments(p, 500, botLock, orgLock); pay[0].amount -= less; pay[1].amount -= short; return { acts: act.fill(buyer, b(r, 'gravuras', 1), { event: ev(r, 'gravuras') }), pay, timed: true } }
await refuse('a buyer who is not the one named', 47, bot, r => buy(r, BOT)); await refuse('the seller 1 shannon short', 27, org, r => buy(r, ORG, 1n)); await refuse('the royalty 1 shannon short', 27, org, r => buy(r, ORG, 0n, 1n))
await step('the named buyer pays the seller and the royalty', org, r => buy(r, ORG))
await step('one on sale for whoever wants it', bot, r => ({ acts: act.list(b(r, 'porto', 5), S.fixed(BOT, 150n * CKB)) }))

// the organizer's powers, an issuer, a claim paid by someone else, a hand over
const P = act.create(ORG, S.H(Buffer.from('badge site/powers')), 50, { ...S.TERMS, open: true, revocable: true, recoverable: true, mutable: true }, Buffer.from(JSON.stringify({ name: 'Cartão de sócio', kind: 'badge' })), BOT), pe = r => r.view.events.get(hex(P.event.id)), p = (r, n) => r.view.badge(P.event.id, n)
await step('an event with every power, whose issuer is the bot', org, () => ({ acts: P }))
await step('the issuer gives two badges to a key', bot, r => ({ acts: act.issue(pe(r), [1, 2].map(n => ({ to: ZOE, content: C(0x50 + n) }))) }))
await step('the bot claims number 3 for a passkey that has no cell', bot, r => ({ acts: act.mint(PIA, pe(r), C(0), [], 0) }))
await refuse('the issuer revokes', 58, bot, r => ({ acts: act.revoke(p(r, 2), pe(r)) }))
await refuse('a badge of an event without that power revoked', 59, org, r => ({ acts: act.revoke(b(r, 'porto', 3), ev(r, 'porto')) }))
await step('the organizer revokes number 2', org, r => ({ acts: act.revoke(p(r, 2), pe(r)) }))
await refuse('its owner moves it after that', 21, bot, async r => { const x = { ...p(r, 2), revoked: undefined, owner: ZOE }; return { acts: act.transfer(x, BOT, await byKey(T('transfer', x, S.lines.transfer(BOT)))) } })
await step('the organizer gives number 1 another owner and content', org, r => ({ acts: act.amend(p(r, 1), BOT, C(0x5a), pe(r)) }))
await refuse('a hand over that shows no cell of the new organizer', 27, org, r => ({ acts: act.handOver(pe(r), BOT, ZERO, 1) }))
await step('the event is handed over to the bot', org, r => ({ acts: act.handOver(pe(r), BOT, ZERO, 1), pay: [{ lock: botLock, amount: 100n * CKB }] }))
await refuse('the first organizer amends after that', 58, org, r => ({ acts: act.amend(p(r, 1), ORG, C(0x5b), pe(r)) }))
await step('the new organizer amends', bot, r => ({ acts: act.amend(p(r, 1), BOT, C(0x5b), pe(r)) }))

const r = await live.load(), fresh = await new Live(client, cfg.shard, cfg.deps).load()
say(hex(fresh.view.tree.root()) === hex(r.view.tree.root()) && fresh.view.txs === r.view.txs, `a reader starting from nothing gets the same tree, ${r.view.txs} transactions, cell ${ccc.fixedPointToString(r.capacity)} CKB`)
for (const x of r.view.badges.values()) console.log('    ', JSON.parse(Buffer.from(r.view.events.get(hex(x.id)).data)).name, x.number, x.burned ? 'burned' : hex(x.owner).slice(0, 10))
await quit()
