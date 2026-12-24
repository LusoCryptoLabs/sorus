// The site's server (testnet only). Reads the shard from the chain, prepares proofs for the
// page, relays what a passkey signs, and runs two bots (an organizer and a buyer) so one
// person can try every action. It holds testnet keys only and never signs for the user.
//   node devnet/app/server.mjs [state file]     then open http://<this machine>:8768/
// PORT and RPC can be set in the environment (a local devnet run uses both). SEND=1 lets it send.
// TLS_PORT with TLS_DIR (key.pem, cert.pem) also answers over https, which some wallets ask of a site.
// WALLET_SDK names a file to use in place of cellula-sdk.
// ORG_KEY and BOT_KEY are files with the bots' keys. Without them the bots are off, and people still
// act with their own wallets on the collections of the organizer named in shard/site.json.
// CODE_URL is where the code is: the pages link to it, and search engines may then list the album.
// PUBLIC=1 is for a server strangers reach, behind a proxy: limits by address, and nothing logged.
// CREATE=1 with SEND=1 makes the collections the organizer does not have yet. DATA is where it writes.
import http from 'node:http'
import https from 'node:https'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { readFileSync, writeFileSync, existsSync, appendFileSync, statSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { gzipSync } from 'node:zlib'
import { build as bundle } from 'esbuild'
import { ccc } from '@ckb-ccc/core'
import { cccA } from '@ckb-ccc/core/advanced'
import { p256 } from '@noble/curves/nist.js'
import { encodeYear, isOf, yearCard, yearSalt } from './year.mjs'
import { verify } from './verify.mjs'
import { page, POLICY } from './pages.mjs'
import * as V from './views.mjs'
import { Gate, BUSY, addressOf, describe, body } from './gate.mjs'
import * as S from '../shard/shard.mjs'
import { Live, toTx, payments, passkeyFields } from '../shard/live.mjs'
import { siteEvents, pebbles, pebbleContents } from '../shard/site-events.mjs'

const { act, hex, bytes, ZERO, H, badgeKey, fileContent, fileOf, filePieces, readFile } = S
const PORT = Number(process.env.PORT ?? 8768)
const CKB = 100000000n
const dir = new URL('.', import.meta.url)
const cfg = JSON.parse(readFileSync(process.argv[2] ?? new URL('../shard/testnet-v3.json', dir), 'utf8'))
const local = cfg.network !== 'testnet', RPC = process.env.RPC ?? 'http://127.0.0.1:8114'
const client = new ccc.ClientPublicTestnet(local
  ? { url: RPC, scripts: { ...cccA.TESTNET_SCRIPTS, Secp256k1Blake160: cfg.secp } }
  : { url: 'https://testnet.ckb.dev/' })
const PUBLIC = process.env.PUBLIC === '1', gate = new Gate({ on: PUBLIC }), DATA = process.env.DATA ? pathToFileURL(process.env.DATA + '/') : dir
// A transaction in a block never changes, so each is asked for once. Kept on disk, or a start reads the shard's whole life again.
const TXS = new URL('txs.jsonl', DATA), txs = new Map(), ask = client.getTransactionNoCache.bind(client)
if (PUBLIC && existsSync(TXS)) for (const l of readFileSync(TXS, 'utf8').split('\n')) try { const tx = ccc.Transaction.fromBytes(l); txs.set(tx.hash(), tx) } catch {}
const reader = Object.create(client, { getTransaction: { value: client.getTransaction.bind(client) }, getTransactionNoCache: { value: async h => {
  if (txs.has(h)) return { transaction: txs.get(h) }; const r = await ask(h)
  if (r?.status === 'committed') { txs.set(h, r.transaction); if (PUBLIC) try { appendFileSync(TXS, ccc.hexFrom(r.transaction.toBytes()) + '\n') } catch (e) { console.log('not kept:', e.message) } }
  return r
} } })
const live = new Live(reader, cfg.shard, cfg.deps), SHARD = live.id
const signerOf = (key, path) => { const k = key ?? (path && readFileSync(path, 'utf8').trim()); return k ? new ccc.SignerCkbPrivateKey(client, k) : null }
const org = signerOf(cfg.keys?.org, process.env.ORG_KEY), buyer = signerOf(cfg.keys?.buyer, process.env.BOT_KEY), BOTS = !!(org && buyer)
const site = JSON.parse(readFileSync(new URL('../shard/site.json', dir), 'utf8'))
const lockOf = async s => (await s.getRecommendedAddressObj()).script
const orgLock = org ? await lockOf(org) : ccc.Script.from(site.organizer), ORG = bytes(orgLock.hash()), buyerLock = buyer ? await lockOf(buyer) : ccc.Script.from(site.buyer), BUYER = bytes(buyerLock.hash())
// Nothing is sent unless SEND=1. Without it every action is built, signed and checked by a node
// (estimate_cycles runs the scripts and stores nothing), and stops there.
const SEND = process.env.SEND === '1'
const FEE_RATE = local ? 1000n : undefined
const pause = ms => new Promise(r => setTimeout(r, ms))
/** Waits for a block. A transaction that lost its place to another use of the shard's cell is gone from the node. */
async function wait(h) {
  for (let i = 0, gone = 0; i < 300; i++) {
    const t = await client.getTransactionNoCache(h).catch(() => null)
    if (t?.status === 'committed') return
    if ((gone = t && t.status !== 'rejected' ? 0 : gone + 1) > 8) throw new Error('the transaction lost its place')
    if (local) await client.waitTransaction(h, 0, 5000).catch(() => {}); await pause(local ? 300 : 2000)
  }
  throw new Error('no block took the transaction')
}

// ---- reading the chain ----
const LOCKS = new URL('locks.json', DATA), locks = live.locks // lock hash -> lock script, for payments
if (!local && existsSync(LOCKS)) for (const l of JSON.parse(readFileSync(LOCKS, 'utf8'))) locks.set(ccc.Script.from(l).hash(), ccc.Script.from(l))
locks.set(hex(ORG), orgLock)
/** Keeps a lock a seller wants to be paid at: the chain has only its hash until it spends something. */
function learn(lock) { const l = ccc.Script.from(lock); if (locks.has(l.hash()) || locks.size > 5000 || bytes(l.args).length > 200) return; locks.set(l.hash(), l); if (!local) writeFileSync(LOCKS, JSON.stringify([...locks.values()].map(l => ({ codeHash: l.codeHash, hashType: l.hashType, args: l.args })))) }
const payLock = h => { const l = locks.get(hex(h)); if (!l) throw new Error('the lock to pay is not known to this server'); return l }
/** The collections this site's organizer made. Anyone can add others to the shard, or hand one over: those can be proven here, and are not shown. */
const house = e => live.makers.get(hex(e.id)) === hex(ORG) && hex(e.organizer) === hex(ORG)
/** A stranger's name is not repeated here: it can be rude, or somebody else's. The proof does not need it. */
const about = e => (house(e) || e.sample ? describe(e.data) : { name: 'A collection by someone else', kind: '' })
const load = () => live.load()
/** For a page: what was read in the last seconds, or before that when the node does not answer. */
let last = null, lastAt = 0
async function recent() {
  if (last && Date.now() - lastAt < (local ? 0 : 3000)) return last
  try { last = await load(); lastAt = Date.now() } catch (e) { if (!last) throw e } return last
}
/** Every key in the tree. */
const keysOf = v => { const n = k => { const [id, x] = k.split(':'); return [bytes(id), Number(x)] }; return [...[...v.events.keys()].map(k => S.eventKey(bytes(k))), ...[...v.badges.keys()].map(k => badgeKey(...n(k)))].map(k => hex(k)) }

// One transaction at a time: each one uses the shard's cell, and the next needs the cell it leaves.
let queue = Promise.resolve(), waiting = 0
/** Runs f(sent) in turn. The answer is what f gives, or the hash passed to sent() while f still waits for the block. */
const serial = f => new Promise((ok, no) => {
  if (waiting >= 40) return no(new Error(BUSY)); waiting++
  queue = queue.then(() => f(ok)).then(ok, no).finally(() => { waiting-- })
})
/** Whether a transaction on its way already uses the shard's cell. Nobody's is replaced by a dearer one. */
const taken = async r => { const x = await client.requestor.request('get_live_cell', [{ tx_hash: r.tip, index: '0x' + r.index.toString(16) }, false, true]); return x?.status !== 'live' }
const LOST = /lost its place|not in a block yet|Dead|Unknown\(OutPoint|RBF|Immature/i // someone used the cell first
/** Sends what make(r) gives for the shard as it is now: { acts, o, files }. Tries again with the new cell when another took this one. */
async function send(signer, make, sent = () => {}) {
  for (let turn = 1; ; turn++) try { return await sendOnce(signer, make, sent) } catch (e) { if (!LOST.test(e.message)) throw e; if (turn > 9) throw new Error(BUSY); await pause(local ? 2000 : 6000) }
}
async function sendOnce(signer, make, sent) {
  const r = await load(); if (SEND && await taken(r)) throw new Error('lost its place')
  const { acts, o = {}, files = [] } = make(r), plan = await live.prepare(r, acts, o), tx = toTx(plan)
  if (PUBLIC && BigInt(plan.toll) > 5n * CKB) throw new Error(BUSY) // too many updates in a row make the next one dear
  await tx.completeFeeBy(signer, FEE_RATE)
  if (files.length) { // pictures: witnesses after those of the inputs, covered by the signature, paid from the change
    while (tx.witnesses.length < tx.inputs.length) tx.witnesses.push('0x')
    for (const f of files) { tx.witnesses.push(hex(f)); tx.outputs.at(-1).capacity -= BigInt(f.length + 8) }
  }
  if (!SEND) {
    const signed = await signer.signTransaction(tx)
    const cycles = await client.estimateCycles(signed)
    return { dry: true, cycles, fee: await tx.getFee(client), size: signed.toBytes().length }
  }
  const h = await signer.sendTransaction(tx); sent(h)
  await wait(h)
  for (let i = 0; i < 240; i++) { if ((await load().catch(() => null))?.tip === h) break; await pause(500) }
  return h
}

// ---- the badge and its sale as they are now ----
const SITE = siteEvents(ORG), siteEvent = (r, k) => r.view.events.get(hex(SITE[k].event.id))
function at(r, p) {
  const id = bytes(p.id), key = hex(id) + ':' + p.number, b = r.view.badges.get(key), s = b?.sale, ev = r.view.events.get(hex(id))
  if (!ev || ev.gone) throw new Error('no such event')
  if (p.number && (!b || b.burned || b.revoked || b.gone)) throw new Error('no such badge')
  if (b?.rules.bound && (p.kind === 'transfer' || p.kind === 'list')) throw new Error('this badge does not change hands')
  return { id, b, s, ev }
}
const inCKB = c => { if (hex(c) !== hex(ZERO)) throw new Error('this site only handles prices in CKB') }
/** A purchase now: the action, and the payments to the seller and to the organizer. */
function purchase(r, p, me) {
  const { b, s, ev } = at(r, p); if (!s) throw new Error('not listed')
  inCKB(s.currency); if (hex(s.only) !== hex(ZERO) && hex(s.only) !== hex(me)) throw new Error('this sale is for another buyer')
  return { acts: act.fill(me, b, { event: ev }), o: { pay: payments(S.priceAt(s, r.header.t), b.rules.royalty, payLock(s.payTo), b.rules.royalty ? payLock(ev.organizer) : null), timed: s.start !== s.end } }
}

// ---- wallet path: the user's lock is the actor and pays the fee ----
async function build(r, kind, p, me) {
  if (p.payLock) learn(p.payLock)
  if (kind === 'fill') { const x = purchase(r, p, me); return live.prepare(r, x.acts, x.o) }
  const { b, ev } = at(r, { ...p, kind })
  if (kind === 'transfer') return live.prepare(r, act.transfer(b, bytes(p.to)))
  if (kind === 'list') return live.prepare(r, act.list(b, S.fixed(bytes(p.payTo ?? me), p.price)))
  if (kind === 'unlist') return live.prepare(r, act.unlist(b))
  if (kind === 'burn') return live.prepare(r, act.burn(b))
  if (kind !== 'mint') throw new Error('unknown action')
  inCKB(ev.terms.currency); const n = ev.issued, known = hex(ev.id) === hex(SITE.pebbles.event.id)
  if (!known && hex(ev.terms.dnaRoot) !== hex(ZERO)) throw new Error('the contents of this collection are not known to this server')
  return live.prepare(r, act.mint(me, ev, known ? pebbleContents[n] : ZERO, known ? pebbles.proofs[n] : [], 1), { pay: ev.terms.price ? [{ lock: payLock(ev.organizer), amount: ev.terms.price }] : [] })
}

// ---- passkey path: the owner signs a text and has no CKB; a bot sends it ----
const LIMIT = 3600 // seconds a signed text is good for
function textFor(r, p) {
  const { b } = at(r, p), l = { transfer: () => S.lines.transfer(bytes(p.to)), list: () => S.lines.list(b, S.fixed(bytes(p.payTo), p.price)), unlist: () => [], burn: () => [] }[p.kind]
  if (!l) throw new Error('unknown action')
  return S.text(SHARD, p.kind, b, l(), p.until)
}
const ownerOfKey = pub => { if (bytes(pub).length !== 64) throw new Error('not a P-256 public key'); return S.keyOwner(bytes(ccc.hashCkb(pub)).slice(0, 20), 1) }
async function relay(p, sent) {
  const r = await load(), { b } = at(r, p), until = Number(p.until)
  if (!Number.isSafeInteger(until) || until <= Date.now() / 1000) throw new Error('the time of this text has passed, sign it again')
  const k = passkeyFields(p.passkey, until, p256)
  if (hex(b.owner) !== hex(k.owner)) throw new Error('this passkey does not own the badge')
  if (!local && !PUBLIC) appendFileSync(new URL('relay.log', DATA), JSON.stringify({ at: new Date().toISOString(), kind: p.kind, clientData: k.clientData, text: textFor(r, p) }) + '\n')
  if (p.payLock) learn(p.payLock)
  const a = { transfer: () => act.transfer(b, bytes(p.to), k.fields), list: () => act.list(b, S.fixed(bytes(p.payTo), p.price), k.fields), unlist: () => act.unlist(b, k.fields), burn: () => act.burn(b, k.fields) }[p.kind]
  if (!a) throw new Error('unknown action')
  return send(buyer, () => ({ acts: a(), o: { timed: true } }), sent) // the relayer pays the fee and cannot change what was signed
}

// ---- bots ----
async function setup() {
  if (!BOTS) return console.log('no keys: the bots are off')
  if (!SEND) return console.log('dry run: nothing is sent (SEND=1 to send)')
  if (local) {
    let bal = 0n
    for await (const c of client.findCellsOnChain({ script: buyerLock, scriptType: 'lock', scriptSearchMode: 'exact' }, 'asc', 200)) bal += c.cellOutput.capacity
    if (bal < 1000n * CKB) { const tx = ccc.Transaction.from({ outputs: [{ lock: buyerLock, capacity: 3000n * CKB }] }); await tx.completeInputsByCapacity(org); await tx.completeFeeBy(org, FEE_RATE); await wait(await org.sendTransaction(tx)) }
  }
  const missing = r => Object.values(SITE).filter(a => !r.view.events.has(hex(a.event.id))), n = missing(await load()).length
  if (n && (local || process.env.CREATE === '1')) { await send(org, r => ({ acts: missing(r) })); console.log('created', n, 'events') } else if (n) console.log(n, 'events are missing (CREATE=1 makes them)')
}
const contentOf = n => new Uint8Array(32).fill(n % 256)
/** People who asked for a badge while a transaction was on its way go together in the next one. */
const asks = []
function issueTo(to) {
  if (bytes(to).length !== 32) throw new Error('not the hash of a lock'); if (asks.length >= 200) throw new Error(BUSY)
  return new Promise((ok, no) => { asks.push({ to: bytes(to), ok, no }); if (asks.length === 1) flush() })
}
const flush = () => serial(async () => {
  const now = asks.splice(0, 32), tell = x => { for (const a of now) a.ok(x) }; if (asks.length) flush()
  try { tell(await send(org, r => { const ev = siteEvent(r, 'porto'); if (!ev) throw new Error('no such event'); return { acts: act.issue(ev, now.map((a, i) => ({ to: a.to, content: contentOf(ev.issued + 1 + i) }))) } }, tell)) } catch (e) { for (const a of now) a.no(e) }
}).catch(e => { for (const a of asks.splice(0)) a.no(e) })
const MOST = 100n * CKB // what the buyer bot pays at most
async function bot(p, sent) {
  const ev = r => siteEvent(r, 'porto') ?? (() => { throw new Error('no such event') })()
  if (p.do === 'picture' && !PUBLIC) { // a badge whose content is the hash of a picture carried by this transaction
    const file = pictureFile(); return send(org, r => ({ acts: act.issue(ev(r), [{ to: ORG, content: fileContent(file) }]), files: filePieces(file) }), sent)
  }
  if (p.do === 'offer') return send(org, r => {
    const e = ev(r), n = e.issued + 1, content = contentOf(n); if (PUBLIC && [...r.view.badges.values()].filter(b => b.sale && hex(b.owner) === hex(ORG)).length >= 5) throw new Error('there are enough for sale, buy one of those')
    return { acts: [act.issue(e, [{ to: ORG, content }]), act.list({ id: e.id, number: n, content, seq: 0, owner: ORG, rules: S.rulesOf(e.terms) }, S.fixed(ORG, 100n * CKB))] }
  }, sent)
  if (p.do === 'buy') { if (p.payLock) learn(p.payLock); return send(buyer, r => { const { b, ev } = at(r, { ...p, kind: 'fill' }); if (!house(ev)) throw new Error('our bot buys only from this album'); if (b.sale && S.priceAt(b.sale, r.header.t) > MOST) throw new Error('our bot buys only up to 100 CKB'); return purchase(r, p, BUYER) }, sent) }
  throw new Error('unknown bot action')
}

// ---- the year badge of CKB Pulse: one per login and year ----
const yearEvent = year => act.create(ORG, yearSalt(year), 100000, S.TERMS, Buffer.from(JSON.stringify({ name: 'CKB Pulse: your year on CKB ' + year, kind: 'year', content: 'devnet/app/year.mjs v1' })))
function yearOf(r, login, year, words) {
  const id = hex(yearEvent(year).event.id), b = [...r.view.badges.values()].find(b => hex(b.id) === id && !b.burned && !b.revoked && !b.gone && isOf(b.content, login))
  return b ? { id, number: b.number, owner: b.owner, seq: b.seq, tx: r.issuedIn.get(id + ':' + b.number), svg: yearCard(b.content, { login, number: b.number, words }) } : null
}
/** Called by the Pulse server on this machine, which computes the numbers in `x`. */
async function issueYear({ x, to, words }) {
  if (!org) throw new Error('the bots are off'); const make = yearEvent(x.year), content = encodeYear(x), r = await load(), known = r.view.events.get(hex(make.event.id))
  if (yearOf(r, x.login, x.year)) throw new Error('this year already has its badge')
  const sent = await send(org, r => { const now = r.view.events.get(hex(make.event.id)); return { acts: [...(now ? [] : [make]), act.issue(now ?? make.event, [{ to, content }])] } })
  return sent.dry ? { ...sent, svg: yearCard(content, { login: x.login, number: (known?.issued ?? 0) + 1, words }) } : sent
}

// ---- the proof page: what a browser needs to check one badge by itself ----
const who = h => (hex(h) === hex(ORG) ? 'the organizer' : hex(h) === hex(BUYER) ? 'our bot' : null)
const SAMPLE = { login: 'LusoCryptoLabs', year: 2026, commits: 466, months: [0, 0, 17, 17, 0, 3, 3, 0, 43, 103, 280, 0], best: 10, weeks: 17, weeksOf: 47, top: 4, rank: 12, people: 343, since: '2025-11' }
/** The short name of each event in an address: the first 8 hex digits of its id, or more when an
 *  earlier event already has them. Events are in chain order, so a later one never takes a name. */
function slugs(r) { const by = new Map(), taken = new Set(); for (const id of r.view.events.keys()) { let n = 8; while (taken.has(id.slice(2, 2 + n))) n++; const s = id.slice(2, 2 + n); taken.add(s); by.set(id, s) } return by }
const pictureFile = () => fileOf('image/webp', readFileSync(new URL('sample.webp', dir)))
const PICTURES = /^image\/(png|jpeg|webp|avif|gif)$/ // drawn as an image, never as a document
/** The picture of a badge, from the witnesses of the transaction that issued it. */
async function pictureOf(r, b) {
  const tx = r.issuedIn.get(b.id + ':' + b.number); if (!tx || !b.content || !house(r.view.events.get(b.id))) return null
  const f = readFile((await client.getTransaction(tx)).transaction.witnesses, b.content)
  return f && PICTURES.test(f.mime) ? f.file : null
}
/** The card of a year, or nothing when the content is not one. */
const card = (content, o) => { try { return yearCard(content, o) } catch { return undefined } }
function badgeInfo(r, id, number, sample) {
  let { tree, events } = r.view, badges = [...r.view.badges.values()], keys = keysOf(r.view), b
  if (sample) { // a badge that is on no chain: the same tree with one more event and one more badge
    const pic = sample === 'picture', data = Buffer.from(JSON.stringify(pic ? { name: 'A picture on chain', kind: 'picture' } : { name: 'Your 2026 on CKB', kind: 'year' })), make = act.create(ORG, H(Buffer.from('sample ' + sample)), 100000, S.TERMS, data), e = { ...make.event, issued: 1, data, sample: true }
    id = hex(e.id); number = 1; b = { id: e.id, number, owner: BUYER, content: pic ? fileContent(pictureFile()) : encodeYear(SAMPLE, Date.UTC(2026, 10, 26)), seq: 0, rules: S.rulesOf(e.terms) }
    tree = tree.set(S.eventKey(e.id), S.eventValue(e)).set(badgeKey(e.id, 1), S.badgeValue(b)); keys = [...keys, hex(S.eventKey(e.id)), hex(badgeKey(e.id, 1))]
    events = new Map(events).set(id, e); badges = [...badges, b]
  } else b = r.view.badges.get(id + ':' + number)
  if (!b || b.gone) throw new Error('this collection has no sticker with that number')
  const e = events.get(id), d = about(e), own = b.burned || b.revoked ? {} : { owner: b.owner, content: b.content, seq: b.seq, rules: b.rules, sale: hex(S.listing(b)) }
  return {
    sample: !!sample, file: sample === 'picture' ? Buffer.from(pictureFile()).toString('base64') : null, id, number, event: { name: d.name, kind: d.kind, organizer: hex(e.organizer) }, house: !!sample || house(e), burned: !!b.burned, revoked: !!b.revoked, ...own, ownerName: own.owner && !sample ? who(b.owner) : null,
    svg: d.kind === 'year' && own.content ? card(b.content, { login: sample ? SAMPLE.login : '', number }) : null,
    root: tree.root(), proof: tree.proof([badgeKey(bytes(id), number)]), type: cfg.shard, node: local ? RPC : 'https://testnet.ckb.dev/', local, keys,
    badges: badges.map(x => ({ id: x.id, number: x.number, burned: !!x.burned, revoked: !!x.revoked, key: badgeKey(x.id, x.number), name: about(events.get(hex(x.id))).name })),
    history: sample ? [] : r.history.get(id + ':' + number) ?? [], tip: r.tip, capacity: r.capacity,
  }
}
const kept = new Map(), headers = { 'x-content-type-options': 'nosniff', 'referrer-policy': 'strict-origin-when-cross-origin' }
/** A file of the site: kept in memory, packed, and asked for again only when it changes. */
function file(req, res, url, t) {
  const when = statSync(url).mtimeMs; let f = kept.get(url.href)
  if (f?.when !== when) { const raw = readFileSync(url), z = !/^(font|image\/(?!svg))/.test(t); f = { when, z, data: z ? gzipSync(raw) : raw, tag: '"' + createHash('sha256').update(raw).digest('hex').slice(0, 20) + '"' }; kept.set(url.href, f) }
  const h = { ...headers, 'cache-control': 'no-cache', etag: f.tag }; if (req.headers['if-none-match']?.includes(f.tag)) { res.writeHead(304, h); return res.end() }
  res.writeHead(200, { ...h, 'content-type': t.startsWith('text') ? t + '; charset=utf-8' : t, ...(f.z ? { 'content-encoding': 'gzip' } : {}) }); res.end(f.data)
}

// the wallets, in one file made at the start (wallets.mjs)
const at_ = p => fileURLToPath(new URL(p, dir)), wallets = bundle({ entryPoints: [at_('wallets.mjs')], bundle: true, write: false, format: 'esm', minify: true, target: 'es2022', platform: 'browser', legalComments: 'none', nodePaths: [at_('../node_modules')], define: { global: 'globalThis' }, ...(process.env.WALLET_SDK ? { alias: { 'cellula-sdk': process.env.WALLET_SDK } } : {}) }).then(r => gzipSync(r.outputFiles[0].contents))
wallets.catch(e => console.log('the wallets were not bundled:', e.message))

// ---- http ----
const text = o => JSON.stringify(o, (k, v) => (typeof v === 'bigint' ? v.toString() : v instanceof Uint8Array ? hex(v) : v))
const json = (res, code, o) => { const z = gzipSync(typeof o === 'string' ? o : text(o)); res.writeHead(code, { ...headers, 'content-type': 'application/json', 'content-encoding': 'gzip', 'cache-control': 'no-store' }); res.end(z) }
/** The album as the pages take it, made once for each state of the shard. */
let made = null
function stateOf(r) {
  if (made?.r === r) return made.text
  const v = r.view, slug = slugs(r), shown = e => e && !e.gone && house(e)
  const t = text({
    capacity: r.capacity, keys: keysOf(v), txs: v.txs - 1, tip: r.tip, heat: v.heat, bots: { on: BOTS, most: MOST, org: ORG, buyer: BUYER, buyerAddress: ccc.Address.fromScript(buyerLock, client).toString() }, network: cfg.network, version: 3, upgradable: !!cfg.upgradable, send: SEND, rpc: local ? RPC : null, secp: local ? cfg.secp : null,
    events: [...v.events.values()].filter(shown).map(e => { const d = about(e); return { id: e.id, slug: slug.get(hex(e.id)), name: d.name, kind: d.kind, max: e.max, issued: e.issued, open: e.terms.open, bound: e.terms.bound, royalty: e.terms.royalty, price: e.terms.price, powers: { revocable: e.terms.revocable, recoverable: e.terms.recoverable, mutable: e.terms.mutable } } }),
    badges: [...v.badges.values()].filter(b => shown(v.events.get(hex(b.id)))).map(b => {
      const s = b.sale; if (b.burned || b.revoked || b.gone) return { id: b.id, number: b.number, burned: !!b.burned, revoked: !!b.revoked, exportedTo: b.gone ?? null }
      return { id: b.id, number: b.number, owner: b.owner, content: b.content, seq: b.seq, rules: b.rules, svg: about(v.events.get(hex(b.id))).kind === 'year' ? card(b.content, { number: b.number }) : undefined, ownerName: who(b.owner), listing: s && hex(s.currency) === hex(ZERO) ? { seller: b.owner, price: S.priceAt(s, r.header.t), only: hex(s.only) === hex(ZERO) ? null : s.only } : null }
    }),
  })
  made = { r, text: t }; return t
}
/** What a page needs from the chain, written into it. A page never waits long for this: when the node is
 *  slow it goes with what was read before, and "Mine" asks again. When nothing was read yet it goes without,
 *  with the places marked, and its script asks for the rest. */
const soonOr = p => Promise.race([p.catch(() => null), pause(400).then(() => null)])
async function filled(name, path) {
  if (!['home', 'mine', 'collection', 'show', 'sums'].includes(name)) return {}
  const r = await soonOr(recent()) ?? last, mode = { dry: SEND ? ' hidden' : ' ', offer: BOTS ? ' ' : ' hidden' }; if (!r) return { fill: mode }
  if (name === 'show' || name === 'sums') {
    const [, , ref, n] = path.split('/'), sample = { example: '1', picture: 'picture' }[ref], id = [...slugs(r)].find(([, s]) => s === ref)?.[0]; if (!sample && !id) return {}
    let B; try { B = badgeInfo(r, id, Number(n), sample) } catch { return {} }
    if (!B.sample && B.content) { const f = await soonOr(pictureOf(r, B)); if (f) B.file = Buffer.from(f).toString('base64') }
    const t = text(B), { title, fill } = V.proof(JSON.parse(t), path.split('/').slice(0, sample ? 3 : 4).join('/'))
    return { title: name === 'show' ? title : 'The sums', given: B.file ? {} : { badge: t }, fill }
  }
  const t = stateOf(r), s = made.o ??= JSON.parse(t), given = { state: t }
  if (name === 'collection') { const e = s.events.find(e => e.slug === path.split('/')[2]); return e ? { title: e.name, ...V.dress(e), given, fill: { col: V.collection(s, e) } } : { given } }
  if (name === 'mine') return { given: { ...given, ...(Date.now() - lastAt > 5000 ? { old: true } : {}) }, fill: { ...mode, market: V.forSale(s, V.offers(s)), mints: V.mints(V.openOnes(s)), open: V.openOnes(s).length ? ' ' : ' hidden' } }
  return { given, fill: { cols: V.doors(s), weigh: V.weigh(s), bytes: V.keyBytes(s), star: V.starOf(s), where: 'Cover' } }
}
const answer = async (req, res) => {
  try {
    const u = new URL(req.url, 'http://x'), ip = addressOf(req, PUBLIC)
    const html = async (name, code = 200) => { const z = gzipSync(page(name, await filled(name, u.pathname).catch(e => (console.log('error', name, e.message), {})))); res.writeHead(code, { 'content-type': 'text/html; charset=utf-8', 'content-encoding': 'gzip', 'cache-control': 'no-cache', 'content-security-policy': POLICY, ...headers }); res.end(z) }
    const named = { '/': 'home', '/mine': 'mine', '/how': 'idea' }[u.pathname]
    if (named) return await html(named)
    if (/^\/c\/[0-9a-f]{8,64}$/.test(u.pathname)) return await html('collection')
    if (/^\/b\/(example|picture|[0-9a-f]{8,64}\/[1-9]\d{0,9})$/.test(u.pathname)) return await html('show')
    if (/^\/b\/(example|picture|[0-9a-f]{8,64}\/[1-9]\d{0,9})\/sums$/.test(u.pathname)) return await html('sums')
    if (u.pathname === '/s' || u.pathname === '/b') { // the addresses of the first prototypes
      const id = u.searchParams.get('id'), to = u.searchParams.get('sample') ? '/b/example' : /^0x[0-9a-f]{64}$/.test(id ?? '') ? `/b/${slugs(await recent()).get(id) ?? id.slice(2)}/${Number(u.searchParams.get('n')) || 1}` : '/'
      res.writeHead(302, { location: to + (u.pathname === '/b' && to !== '/' ? '/sums' : '') }); return res.end()
    }
    if (u.pathname === '/ui.css') return file(req, res, new URL('ui.css', dir), 'text/css')
    if (u.pathname === '/fonts/Archivo-latin-wdth.woff2') return file(req, res, new URL('.' + u.pathname, dir), 'font/woff2')
    const three = u.pathname.match(/^\/lib\/three\/((?:build|examples\/jsm\/(?:postprocessing|shaders))\/[A-Za-z0-9.]+\.js)$/)
    if (three) return file(req, res, new URL('../node_modules/three/' + three[1], dir), 'text/javascript')
    if (['/ui.mjs', '/home.mjs', '/book.mjs', '/art.mjs', '/collection.mjs', '/idea.mjs', '/mine.mjs', '/sums.mjs', '/prove.mjs', '/show.mjs', '/show-stage.mjs', '/progress.mjs', '/views.mjs'].includes(u.pathname)) return file(req, res, new URL('.' + u.pathname, dir), 'text/javascript')
    if (u.pathname === '/cellula-wallet.svg') return file(req, res, new URL('.' + u.pathname, dir), 'image/svg+xml')
    if (u.pathname === '/lib/wallets.js') { const js = await wallets; res.writeHead(200, { 'content-type': 'text/javascript; charset=utf-8', 'content-encoding': 'gzip', 'cache-control': 'no-cache' }); return res.end(js) }
    const lib = u.pathname.match(/^\/lib\/hashes\/(_?[a-z0-9]+\.js)$/) // blake2b, from node_modules
    if (lib) return file(req, res, new URL(lib[1], import.meta.resolve('@noble/hashes/blake2.js')), 'text/javascript')
    if (u.pathname === '/api/badge') {
      const q = u.searchParams, v = await recent()
      const id = [...slugs(v)].find(([, s]) => s === q.get('ref'))?.[0]
      if (!q.get('sample') && !id) throw new Error('there is no collection at this address')
      const info = badgeInfo(v, id, Number(q.get('n')), q.get('sample'))
      if (!info.sample && info.content) { const f = await pictureOf(v, info); if (f) info.file = Buffer.from(f).toString('base64') }
      return json(res, 200, info)
    }
    if (u.pathname === '/verify.py') { // the same check in one file with no dependencies, with this badge inside
      const b = badgeInfo(await recent(), u.searchParams.get('id'), Number(u.searchParams.get('n')))
      res.writeHead(200, { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store', ...(u.searchParams.has('file') ? { 'content-disposition': 'attachment; filename="verify.py"' } : {}) })
      return res.end(verify(b))
    }
    if (u.pathname === '/api/tx') { // whether a transaction is in the album, or on its way, or gone
      const h = u.searchParams.get('h'), r = await recent(); if (!/^0x[0-9a-f]{64}$/.test(h)) throw new Error('not a transaction hash')
      if ([...r.history.values()].some(l => l.some(x => x.tx === h))) return json(res, 200, { is: 'done' })
      const s = (await client.getTransactionNoCache(h).catch(() => ({ status: 'unknown' })))?.status; return json(res, 200, { is: !s || s === 'rejected' ? 'gone' : 'waiting' })
    }
    if (u.pathname === '/api/others') { // what these owners hold of collections this site did not make
      const r = await recent(), who = new Set((u.searchParams.get('owner') ?? '').split(',').slice(0, 20)), slug = slugs(r)
      const all = [...r.view.badges.values()].filter(b => !b.burned && !b.revoked && !b.gone && who.has(hex(b.owner)) && !house(r.view.events.get(hex(b.id))))
      return json(res, 200, { count: all.length, some: all.slice(-12).map(b => ({ slug: slug.get(hex(b.id)), number: b.number })) })
    }
    if (u.pathname === '/api/state') {
      return json(res, 200, stateOf(await recent()))
    }
    if (u.pathname === '/api/year' && !PUBLIC && req.method === 'POST') {
      if (!/^(::ffff:)?127\.0\.0\.1$|^::1$/.test(req.socket.remoteAddress)) return json(res, 403, { error: 'only from this machine' })
      const p = await body(req)
      if (p.x) return json(res, 200, { tx: await serial(() => issueYear({ ...p, to: ownerOfKey(p.pub) })) })
      return json(res, 200, { send: SEND, badge: yearOf(await load(), p.login, p.year, p.words), preview: p.preview ? yearCard(encodeYear(p.preview), { login: p.login, words: p.words }) : null })
    }
    if (req.method === 'POST' && gate.flood(ip)) return json(res, 429, { error: BUSY })
    if (u.pathname === '/api/owner') return json(res, 200, { owner: ownerOfKey('0x' + (u.searchParams.get('pub') ?? '').replace(/^0x/, '')) })
    if (u.pathname === '/api/build' && req.method === 'POST') { const p = await body(req), r = await load(); if (SEND && await taken(r)) throw new Error('somebody is changing the album right now, try again in a few seconds'); return json(res, 200, await build(r, p.kind, p, bytes(p.me))) }
    if (u.pathname === '/api/text' && req.method === 'POST') { const p = await body(req); p.until = Math.floor(Date.now() / 1000) + LIMIT; return json(res, 200, { text: textFor(await load(), p), until: p.until }) }
    if (u.pathname === '/api/relay' && req.method === 'POST') { if (!BOTS) throw new Error('the bots are off'); const p = await body(req); return json(res, 200, { tx: await gate.count([['relay', ip]], () => serial(sent => relay(p, sent))) }) }
    if (u.pathname === '/api/bot' && req.method === 'POST') { if (!BOTS) throw new Error('the bots are off'); const p = await body(req); if (p.do === 'issue' && !/^0x[0-9a-f]{64}$/.test(p.to)) throw new Error('not the hash of a lock'); const asks = [...(p.do === 'issue' ? [['given', p.to]] : []), ...(['issue', 'offer', 'buy'].includes(p.do) ? [[p.do, ip]] : [])]; return json(res, 200, { tx: await gate.count(asks, () => (p.do === 'issue' ? issueTo(p.to) : serial(sent => bot(p, sent)))) }) }
    if (/text\/html/.test(req.headers.accept ?? '')) return await html('missing', 404)
    json(res, 404, { error: 'not found' })
  } catch (e) { const ours = e?.constructor === Error; console.log(ours ? 'refused' : 'error', e?.message); if (res.headersSent) return res.end(); json(res, ours ? 400 : 500, { error: String(e?.message ?? e).slice(0, 300) }) }
}
if (process.env.TLS_PORT) https.createServer({ key: readFileSync(process.env.TLS_DIR + '/key.pem'), cert: readFileSync(process.env.TLS_DIR + '/cert.pem') }, answer).listen(Number(process.env.TLS_PORT), '0.0.0.0', () => console.log('https on', process.env.TLS_PORT))
http.createServer(answer).listen(PORT, '0.0.0.0', async () => {
  console.log('listening on', PORT)
  await recent().catch(e => console.log('the chain could not be read', e.message)); await serial(setup).catch(e => console.log('setup failed', e.message))
  console.log('ready')
})
