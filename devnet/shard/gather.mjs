// The gatherer: takes what many people signed and sends it in as few transactions as it can, over
// the lanes of a collection. It pays the fees and holds no power: it can send an intent or not, and
// cannot change one. Anyone can run one, several can run at once, and what one does the others see on
// the chain. It keeps nothing on disk: a signed intent sent again after a restart does no harm, and
// an issue does none with `once`.
import { ccc } from '@ckb-ccc/core'
import { p256 } from '@noble/curves/nist.js'
import { secp256k1 } from '@noble/curves/secp256k1.js'
import { sha256 } from '@noble/hashes/sha2.js'
import * as S from './shard.mjs'
import { follow } from './read.mjs'
import { codeDeps } from './code.mjs'

const { act, hex, bytes, ZERO, H } = S, eq = S.same, sleep = ms => new Promise(r => setTimeout(r, ms))
const MAX = 32, FREE_HEAT = 16, PENDING = 20 // the node keeps at most 25 unconfirmed in a row
const CYCLES = { base: 3e6, key: 5.6e6, pass: 16.2e6, own: 1.5e6 } // measured, both scripts
const WEIGHT = 0.000170571386 // bytes a cycle is worth when a miner orders transactions
class Refused extends Error {}
const no = (why, more) => { throw Object.assign(new Refused(why), more) }, te = new TextEncoder(), utf8 = b => new TextDecoder().decode(b)
const url64 = b => btoa(String.fromCharCode(...b)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
const PLAIN = { scriptLenRange: [0, 1], outputDataLenRange: [0, 1] }, CKB = 100000000n, LEAST = 63n * CKB // a cell to pay from is never smaller
const at = o => ccc.hexFrom(o.txHash) + ':' + Number(o.index)

// ---- is this intent good on this state? ----
function split(auth) { const b = bytes(auth), v = new DataView(b.buffer, b.byteOffset); if (b.length < 29 || b[0] > 1) no('not a signature this protocol knows'); return { alg: b[0], until: Number(v.getBigUint64(1, true)), hash: b.slice(9, 29), rest: b.slice(29) } }
/** The owner that signed `text`, or null. The same checks the scripts make. */
export function signer(auth, text) {
  const a = split(auth), t = te.encode(text), r = a.rest
  try {
    if (a.alg === 0) { const pub = secp256k1.recoverPublicKey(Uint8Array.from([r[64], ...r.slice(0, 64)]), H(te.encode('Nervos Message:'), t), { prehash: false }); return r.length === 65 && eq(H(pub).slice(0, 20), a.hash) ? S.keyOwner(a.hash, 0) : null }
    const v = new DataView(r.buffer, r.byteOffset), n = v.getUint16(0, true), ad = r.slice(2, 2 + n), m = v.getUint16(2 + n, true), cd = r.slice(4 + n, 4 + n + m), pub = r.slice(4 + n + m, 68 + n + m), sig = r.slice(68 + n + m)
    const want = `{"type":"webauthn.get","challenge":"${url64(t)}"`
    return ad.length >= 37 && ad[32] & 1 && sig.length === 64 && utf8(cd).startsWith(want) && eq(H(pub).slice(0, 20), a.hash) && p256.verify(sig, sha256(ccc.bytesConcat(ad, sha256(cd))), Uint8Array.from([4, ...pub]), { prehash: false, lowS: false }) ? S.keyOwner(a.hash, 1) : null
  } catch { return null }
}
/** Turns an intent into an action on `v`, or says why not. `me` is the lock that pays. */
function plan(i, v, shard, me) {
  const e = i.id && v.events.get(hex(i.id)), sign = (b, lines, auth) => { if (i.unchecked) return b.owner; const s = split(auth), o = signer(auth, S.text(shard, i.kind, b, lines, s.until)); if (!o) no('the signature is not for this action on this badge as it is now'); if (!eq(o, b.owner)) no('whoever signed does not own the badge'); return o }
  const find = (id, n, seq) => { const b = v.badge(bytes(id), n); if (!b || b.burned || b.revoked || b.gone) no('there is no such badge'); if (seq !== undefined && b.seq !== seq) no(b.seq > seq ? 'the badge moved since this was signed' : 'this was signed for a later moment'); return b }
  if (i.kind === 'create') { const a = act.create(me, bytes(i.salt), i.max, i.terms, bytes(i.data)); if (v.events.has(hex(a.event.id))) no('the event exists'); return { a, then: { kind: 'create', id: a.event.id, event: a.event }, cost: CYCLES.own } }
  if (i.kind === 'issue') { if (!e || e.gone) no('there is no such event here', { full: true }); if (!eq(e.organizer, me) && !eq(e.issuer, me)) no('only the organizer or the issuer issues'); if (e.issued >= e.max) no('all were issued', { full: true }); return { a: act.issue(e, [{ to: bytes(i.to), content: bytes(i.content), path: i.path }]), then: { kind: 'issue', id: e.id, issued: e.issued, badges: [{ id: e.id, number: e.issued + 1, content: bytes(i.content), seq: 0, owner: bytes(i.to), rules: S.rulesOf(e.terms) }] }, cost: CYCLES.own } }
  const cost = a => (split(a).alg ? CYCLES.pass : CYCLES.key)
  if (i.kind === 'swap') {
    const x = find(i.id, i.number, i.seq), y = find(i.id2, i.number2, i.seq2); if (x.rules.bound || y.rules.bound) no('the badge cannot change hands'); if (x === y) no('a badge cannot be swapped with itself')
    sign(x, S.lines.swap(y), i.auth); sign(y, S.lines.swap(x), i.auth2); return { a: act.swap(x, y, bytes(i.auth), bytes(i.auth2)), then: { kind: 'swap', id: x.id, a: x, b: y }, cost: cost(i.auth) + cost(i.auth2) }
  }
  const b = find(i.id, i.number, i.seq), auth = bytes(i.auth); if (b.rules.bound && ['transfer', 'list'].includes(i.kind)) no('the badge cannot change hands')
  if (b.seq === 0xffffffff && !['burn', 'export'].includes(i.kind)) no('the badge can only leave')
  const make = { transfer: () => { const to = bytes(i.to); if (eq(to, ZERO)) no('to nobody'); return [S.lines.transfer(to), act.transfer(b, to, auth), { to }] }, list: () => [S.lines.list(b, i.sale), act.list(b, i.sale, auth), { sale: i.sale }], unlist: () => [[], act.unlist(b, auth), {}], burn: () => [[], act.burn(b, auth), {}], export: () => { const dest = bytes(i.dest); return [S.lines.export(dest), act.export(b, dest, auth), { dest }] } }[i.kind]
  if (!make) no('unknown action'); const [lines, a, more] = make(); sign(b, lines, i.auth); return { a, then: { ...b, kind: i.kind, ...more }, cost: cost(i.auth) }
}

export class Gatherer {
  /** signer: a CKB key, which pays, and is the organizer or the issuer when it also issues. lanes: the type script of each shard.
   *  numberOf(lane, n): what a badge of a lane is called. keep: for how long a finished ticket is remembered, in seconds. */
  constructor({ client, signer: payer, lanes, deps, onEvent = () => {}, numberOf = (lane, n) => n, keep = 3600 }) { Object.assign(this, { client, payer, deps, onEvent, numberOf, keep, tickets: new Map(), asked: new Map(), holders: new WeakMap(), stopped: false, stats: { transactions: 0, actions: 0, refusedByNode: 0, resyncs: 0, fees: 0n } }); this.lanes = lanes.map((type, n) => ({ n, type, id: bytes(type.hash()), queue: [], pending: [], limit: MAX, seen: new Map() })) }
  async start(perLane = 1000n * CKB) {
    this.lock = (await this.payer.getRecommendedAddressObj()).script; this.me = bytes(this.lock.hash()); this.perLane = perLane
    await this.client.cache.clear() // what it remembers of the payer's cells may be spent by now
    await this.#fund(this.lanes); for (const l of this.lanes) await this.sync(l)
    this.running = this.#loop(); return this
  }
  /** Gives each of these lanes a cell of its own to pay from, so that lanes never wait for each other. */
  #fund(lanes) {
    const work = async () => {
      const taken = new Set(this.lanes.flatMap(l => (lanes.includes(l) ? [] : [l.fee, l.fee0, ...l.pending.map(p => p.fee)])).filter(Boolean).map(f => at(f.out))), need = this.perLane * BigInt(lanes.length) + LEAST + CKB
      const tx = ccc.Transaction.from({ outputs: lanes.map(() => ({ lock: this.lock, capacity: this.perLane })) }); let sum = 0n
      for await (const c of this.client.findCellsOnChain({ script: this.lock, scriptType: 'lock', scriptSearchMode: 'exact', filter: PLAIN, withData: true }, 'desc', 100)) { if (sum >= need) break; if (taken.has(at(c.outPoint)) || !await this.client.getCellLiveNoCache(c.outPoint, false, true)) continue; tx.addInput(c); sum += c.cellOutput.capacity }
      if (sum < need) throw Object.assign(new Error(`Insufficient CKB: the gatherer needs ${ccc.fixedPointToString(need)} in cells of its own`), { funds: true })
      await tx.completeFeeBy(this.payer, 1000n); this.secp = tx.cellDeps.slice()
      const h = await this.payer.sendTransaction(tx); await this.client.cache.markUnusable(lanes.map((l, index) => ({ txHash: h, index }))) // kept from what else this wallet does with this client
      await this.client.waitTransaction(h, 0, 120000)
      lanes.forEach((l, n) => { l.fee = l.fee0 = { out: { txHash: h, index: n }, capacity: this.perLane } })
    }
    const p = (this.funding ?? Promise.resolve()).then(work); this.funding = p.catch(() => {}); return p
  }
  /** Sends nothing more. A ticket that was not finished keeps the state it had. */
  async stop() { this.stopped = true; await this.running; for (const l of this.lanes) await this.client.cache.markUsable({ outPoint: l.fee.out, cellOutput: { lock: this.lock, capacity: l.fee.capacity }, outputData: '0x' })
    for (const t of this.tickets.values()) t.settle(t)
  }
  /** Hands over an intent. Returns a ticket: { id, state: 'waiting' | 'sent' | 'done' | 'refused', why, tx, block, number }, and
   *  `finished`, a promise of it. An issue with no lane goes where fewest were given, and with `once` somebody who has a badge
   *  of the collection, or is waiting for one, gets no other. */
  submit(i) {
    const key = i.kind === 'issue' && hex(i.id), who = i.once && key + hex(i.to), same = who && this.asked.get(who); if (same) return same
    const t = { id: crypto.randomUUID(), state: 'waiting', since: Date.now() }, free = key && i.lane === undefined, l = free ? this.#roomy(key) ?? this.lanes[0] : this.lanes[i.lane], has = i.once && this.#has(key, hex(i.to)); Object.defineProperty(t, 'finished', { value: new Promise(r => Object.defineProperty(t, 'settle', { value: r })) })
    this.tickets.set(t.id, t); if (who) { this.asked.set(who, t); t.finished.then(() => this.asked.delete(who)) }
    if (has) { t.number = has; this.#done(t, undefined, null, 'they already had one') } else if (!l) this.#refuse(t, 'there is no such lane'); else l.queue.push({ i, t, key, free }); return t
  }
  /** The lane that has given fewest of an event and has numbers left, so that numbers go up with no gaps; or none. */
  #roomy(key, not) { let best, least = Infinity; for (const l of this.lanes) { const e = l !== not && l.now?.view.events.get(key); if (!e || (e.gone && !eq(e.gone, ZERO))) continue; let n = e.issued; for (const q of l.queue) if (q.key === key) n++; if (n < e.max && n < least) { least = n; best = l } } return best }
  /** The number of a badge this owner has or had, in any lane. */
  #has(key, to) {
    for (const l of this.lanes) {
      const v = l.now.view; let m = this.holders.get(v); if (!m) { m = new Map(); for (const b of v.badges.values()) m.set(hex(b.id) + hex(b.owner), b.number); this.holders.set(v, m) }
      const n = m.get(key + to); if (n) return this.numberOf(l.n, n)
    }
  }

  /** Reads the lane from the chain and settles what was in flight. */
  async sync(l) {
    let r; const old = l.sure; try { r = await follow(this.client, l.type, old?.view, old?.tip ?? null) } catch (e) { if (!old) throw e; r = await follow(this.client, l.type) }
    const info = await this.client.getTransactionNoCache(r.tip); if (info?.status !== 'committed') { await sleep(500); return this.sync(l) }
    const head = await this.client.getHeaderByHash(info.blockHash), here = new Set(r.actions.map(a => a.tx)), back = []
    for (const p of l.pending) { if (here.has(p.hash)) { l.fee0 = p.fee; for (const q of p.list) this.#done(q.t, p.hash, Number(head.number)) } else back.push(...p.list) }
    l.sure = { view: r.view, tip: r.tip, index: r.index, capacity: r.capacity, born: Number(head.number), header: { hash: head.hash, t: Math.floor(Number(head.timestamp) / 1000) } }; l.guard = r.lock
    // what is already on the chain, whoever sent it: a signed action ends in its signature
    for (const a of r.actions) l.seen.set(a.raw.slice(-128), a.tx)
    l.queue = [...back, ...l.queue].filter(q => { if (q.t.ended) return false; const h = q.sent?.find(x => here.has(x.hash)); if (h) { q.t.number = h.number; this.#done(q.t, h.hash, Number(head.number)) } return !h && !this.#already(l, q) })
    l.pending = []; l.now = { view: r.view, out: { txHash: r.tip, index: r.index }, capacity: r.capacity }; l.fee = l.fee0 ?? l.fee; l.fee0 = l.fee
    if (l.fee.capacity < LEAST || !await this.client.getCellLiveNoCache(l.fee.out, false, false)) await this.#fund([l]) // used up, or spent by this wallet elsewhere
  }
  #already(l, q) { const a = q.i.auth2 ?? q.i.auth, tx = a && l.seen.get(hex(a).slice(-128)); if (tx) this.#done(q.t, tx, null, 'already on the chain, sent by another'); return !!tx }
  #done(t, tx, block, why) { Object.assign(t, { state: 'done', tx, block, why, took: Date.now() - t.since, ended: Date.now() }); t.settle(t); this.onEvent('done', t) }
  #refuse(t, why) { Object.assign(t, { state: 'refused', why, ended: Date.now() }); delete t.number; t.settle(t); this.onEvent('refused', t) }

  /** Fills one transaction from the queue. */
  async #send(l) {
    const first = !l.pending.length, tip = first ? Number(await this.client.getTip()) : 0, rest = first ? Math.max(1, Math.min(tip - l.sure.born, 255)) : 0, { heat } = S.heatAfter(l.now.view.heat, rest)
    if (heat > FREE_HEAT || l.pending.length >= PENDING) return false // the cell is warm: let it rest rather than pay
    if (l.fee.capacity < LEAST) { if (first) await this.#fund([l]); return false }
    if (!first && l.queue[0].late) return false // it waits for a block of its own: put nothing more on top
    const start = l.now.view, v = start.copy(), list = [], fields = [], keys = [], left = []; let cycles = CYCLES.base, timed = false, size = 0, fresh = false
    for (const q of l.queue) {
      if (list.length >= l.limit || size > 400000) { left.push(q); continue }
      if (q.i.once) { const n = this.#has(q.key, hex(q.i.to)); if (n) { q.t.number = n; this.#done(q.t, undefined, null, 'they already had one'); continue } }
      let p; try { p = plan(q.i, v, l.id, this.me); const until = [q.i.auth, q.i.auth2].filter(Boolean).map(a => split(a).until).filter(Boolean)
        if (until.length) { if (Math.min(...until) <= l.sure.header.t) no('its time has passed'); if (!first) { q.late ??= l.pending.length > 3; left.push(q); continue } timed = true } // a time limit is held against a block, so not on top of an unconfirmed update
      } catch (e) { if (!(e instanceof Refused)) throw e
        if (!fresh && !(fresh = !!await this.client.getCellLiveNoCache(l.now.out, false, true))) { await sleep(700); await this.sync(l); return false } // somebody used the shard: it may be good on what is there now
        const other = e.full && q.free && this.#roomy(q.key, l); if (other) { other.queue.push(q); continue }
        if (e.full && q.free && this.lanes.length > 1 && Date.now() < (q.hope ??= Date.now() + 8000)) { for (const x of this.lanes) if (x !== l) x.look = true; left.push(q); continue } // another lane may have room since it was read
        if (!this.#already(l, q)) this.#refuse(q.t, e.message); continue }
      v.apply(p.then); list.push(q); q.number = p.then.kind === 'issue' ? this.numberOf(l.n, p.then.badges[0].number) : undefined; fields.push(p.a.fields); for (const [k] of p.a.changes) keys.push(k); cycles += p.cost; size += p.a.fields.length
    }
    l.queue = left; if (!list.length) return false
    v.heat = heat; const payload = ccc.bytesConcat(S.u16(list.length), ...fields, start.tree.proof(keys)), shardOut = { lock: l.guard, type: l.type, capacity: l.now.capacity }
    const tx = ccc.Transaction.from({ inputs: [{ previousOutput: l.now.out, since: rest ? 0x80n << 56n | BigInt(rest) : 0n, cellOutput: shardOut, outputData: '0x' }, { previousOutput: l.fee.out, cellOutput: { lock: this.lock, capacity: l.fee.capacity }, outputData: '0x' }], outputs: [shardOut, { lock: this.lock, capacity: l.fee.capacity }], outputsData: [S.cellData(v.tree.root(), heat), '0x'], headerDeps: timed ? [l.sure.header.hash] : [], witnesses: [ccc.WitnessArgs.from({ outputType: hex(payload) }).toBytes(), ccc.WitnessArgs.from({ lock: '0x' + '00'.repeat(65) }).toBytes()] })
    this.code ??= await codeDeps(this.client, this.deps); tx.addCellDeps(...this.secp, ...this.code); const fee = BigInt(Math.ceil(Math.max(tx.toBytes().length + 4, cycles * WEIGHT))) * 11n / 10n // 1100 shannons per KB of weight
    tx.outputs[1].capacity -= fee
    try {
      const done = await this.payer.signOnlyTransaction(tx), hash = done.hash(); for (const q of list) (q.sent ??= []).push({ hash, number: q.number }) // before it goes: the answer may be lost
      await this.client.sendTransactionNoCache(done, 'passthrough'); await this.client.cache.markUnusable(l.fee.out, { txHash: hash, index: 1 })
      l.pending.push({ hash, from: l.now.out.txHash, list, view: v, fee: { out: { txHash: hash, index: 1 }, capacity: tx.outputs[1].capacity } }); l.now = { view: v, out: { txHash: hash, index: 0 }, capacity: l.now.capacity }; l.fee = l.pending.at(-1).fee
      for (const q of list) Object.assign(q.t, { state: 'sent', tx: hash, ...(q.number && { number: q.number }) }); this.stats.transactions++; this.stats.actions += list.length; this.stats.fees += fee; l.limit = Math.min(MAX, l.limit * 2); this.onEvent('sent', { lane: l.n, actions: list.length, hash }); return true
    } catch (e) {
      const why = String(e.message), code = why.match(/error code (-?\d+)/)?.[1] ?? why.match(/ExceededMaximumCycles/)?.[0]; l.queue = [...list, ...l.queue]
      if (code) { // one of these is bad in a way only the scripts see: halve until it is alone
        this.stats.refusedByNode++; if (list.length === 1) { l.queue.shift(); this.#refuse(list[0].t, `the scripts refuse it (code ${code})`); l.limit = MAX } else l.limit = Math.ceil(list.length / 2); return true
      }
      this.code = null; this.stats.resyncs++; this.onEvent('resync', { lane: l.n, why: why.slice(0, 160) }); await sleep(700); await this.sync(l); return false // someone else used the cell
    }
  }
  /** Whether the node's index still has the shard's cell that `p` spent: what is read from it would be old. */
  async #behind(l, p) { for await (const c of this.client.findCellsOnChain({ script: l.type, scriptType: 'type', scriptSearchMode: 'exact', withData: true }, 'asc', 1)) return c.outPoint.txHash === p.from; return true }
  /** What of ours is in a block by now. */
  async #settle(l) {
    while (l.pending.length) {
      const p = l.pending[0], s = await this.client.getTransactionNoCache(p.hash)
      if (s?.status === 'committed') { if (await this.#behind(l, p)) return; const h = await this.client.getHeaderByHash(s.blockHash), n = Number(h.number); l.sure = { view: p.view, tip: p.hash, index: 0, capacity: l.now.capacity, born: n, header: { hash: h.hash, t: Math.floor(Number(h.timestamp) / 1000) } }; l.fee0 = p.fee; l.pending.shift(); for (const q of p.list) this.#done(q.t, p.hash, n); continue }
      if (!s || s.status === 'rejected' || s.status === 'unknown') { this.stats.resyncs++; this.onEvent('resync', { lane: l.n, why: s?.status ?? 'unknown' }); await sleep(500); await this.sync(l) } return
    }
  }
  async #loop() { await Promise.all(this.lanes.map(async l => { while (!this.stopped) { try { if (l.look && !l.pending.length) await this.sync(l); l.look = false; await this.#settle(l); while (!this.stopped && l.queue.length && await this.#send(l)); if (!l.n) this.#forget() } catch (e) { this.onEvent('trouble', { lane: l.n, why: String(e.stack ?? e).slice(0, 400) }); await sleep(e.funds ? 15000 : 1000) } await sleep(250) } })) }
  #forget() { const old = Date.now() - this.keep * 1000; for (const [id, t] of this.tickets) if (t.ended < old) this.tickets.delete(id) }
  /** For people: how things stand. */
  report() { const n = s => [...this.tickets.values()].filter(t => t.state === s).length; return { waiting: n('waiting'), sent: n('sent'), done: n('done'), refused: n('refused'), lanes: this.lanes.map(l => ({ waiting: l.queue.length, unconfirmed: l.pending.length, heat: l.now?.view.heat })) } }
}
