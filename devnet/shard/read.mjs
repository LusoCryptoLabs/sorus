// A reader: decodes the actions of a transaction and replays them into records and the
// tree. Written from SPEC.md, apart from the builders in shard.mjs. A node is all it needs.
import { ccc } from '@ckb-ccc/core'
import { H, hex, bytes, ZERO, BURNED, REVOKED, readFlags, eventKey, badgeKey, keyOwner, badgeValue, eventValue, exportedBadge, exportedEvent, eventId, importedId } from './shard.mjs'
import { Tree } from './smt.mjs'

const zero = b => hex(b) === hex(ZERO), name = (id, n) => hex(id) + ':' + n
/** What a shard holds. `copy` is cheap for the tree and shallow for the records. */
export class View {
  constructor() { this.tree = new Tree(); this.events = new Map(); this.badges = new Map(); this.heat = 0; this.txs = 0 }
  copy() { return Object.assign(new View(), this, { events: new Map(this.events), badges: new Map(this.badges) }) }
  badge(id, n) { return this.badges.get(name(id, n)) }
  #event(e) { this.events.set(hex(e.id), e); this.tree = this.tree.set(eventKey(e.id), e.gone && !zero(e.gone) ? exportedEvent(e.gone, e) : eventValue(e)) }
  #badge(b) { this.badges.set(name(b.id, b.number), b); this.tree = this.tree.set(badgeKey(b.id, b.number), b.revoked ? REVOKED : b.burned ? BURNED : b.gone ? exportedBadge(b.gone, b) : badgeValue(b)) }
  /** Applies one decoded action. */
  apply(a) {
    const own = b => ({ id: a.id, number: b.number, content: b.content, seq: b.seq, rules: b.rules, owner: b.owner }), next = (b, owner, sale) => this.#badge({ ...own(b), owner, seq: b.seq + 1, sale })
    if (a.kind === 'create' || a.kind === 'importEvent') this.#event(a.event)
    else if (a.kind === 'issue' || a.kind === 'mint') { for (const b of a.badges) this.#badge(b); this.#event({ ...this.events.get(hex(a.id)), issued: a.issued + a.badges.length }) }
    else if (a.kind === 'transfer') next(a, a.to); else if (a.kind === 'list') next(a, a.owner, a.sale); else if (a.kind === 'unlist') next(a, a.owner)
    else if (a.kind === 'fill') next(a, a.to)
    else if (a.kind === 'burn') this.#badge({ ...own(a), burned: true }); else if (a.kind === 'export') this.#badge({ ...own(a), gone: a.dest })
    else if (a.kind === 'swap') { const [x, y] = [a.a, a.b]; for (const [b, to] of [[x, y.owner], [y, x.owner]]) this.#badge({ ...b, owner: to, seq: b.seq + 1 }) }
    else if (a.kind === 'exportEvent') this.#event({ ...this.events.get(hex(a.id)), gone: a.dest }); else if (a.kind === 'importBadge') this.#badge(a.badge)
    else if (a.kind === 'handOver') this.#event({ ...this.events.get(hex(a.id)), organizer: a.organizer, issuer: a.issuer })
    else if (a.kind === 'revoke') this.#badge({ ...own(a), revoked: true })
    else if (a.kind === 'amend') this.#badge({ ...own(a), owner: a.to, content: a.newContent, seq: a.seq + 1 })
  }
}

/** The n actions of an `output_type` field. Each has its own bytes in `raw`. */
export function decode(payload, actor) {
  const b = bytes(payload), dv = new DataView(b.buffer, b.byteOffset, b.byteLength); let p = 0
  const take = n => { if (p + n > b.length) throw new Error('action cut short'); p += n; return b.slice(p - n, p) }, at = n => { take(n); return p - n }
  const r1 = () => take(1)[0], r2 = () => dv.getUint16(at(2), true), r4 = () => dv.getUint32(at(4), true), r8 = () => dv.getBigUint64(at(8), true), r16 = () => { const lo = r8(); return lo | (r8() << 64n) }, r32 = () => take(32)
  const terms = () => { const f = r1(), royalty = r2(), price = r16(), currency = r32(), dnaRoot = r32(); return { open: !!(f & 1), ...readFlags(f), royalty, price, currency, dnaRoot } }
  const event = () => ({ organizer: r32(), issuer: r32(), from: r32(), max: r4(), issued: r4(), meta: r32(), terms: terms() }), rules = ({ open, price, currency, dnaRoot, ...t }) => t
  const head = () => { const h = { id: r32(), number: r4(), content: r32(), seq: r4() }; h.rules = { ...readFlags(r1()), royalty: r2() }; return h }
  const sale = () => ({ payTo: r32(), only: r32(), currency: r32(), start: r16(), end: r16(), t0: Number(r8()), t1: Number(r8()) })
  const auth = () => { const alg = r1(); if (alg === 0xff) return actor; r8(); const h = take(20); if (alg === 0) take(65); else { take(r2()); take(r2()); take(128) } return keyOwner(h, alg) }
  const one = () => {
    const k = r1()
    if (k === 1) { const salt = r32(), issuer = r32(), max = r4(), t = terms(), data = take(r4()), id = eventId(actor, salt); return { kind: 'create', id, event: { id, organizer: actor, issuer, from: ZERO, max, issued: 0, meta: H(data), terms: t, data } } }
    if (k === 2) { const id = r32(), e = event(), n = r2(), badges = []; for (let i = 0; i < n; i++) { const owner = r32(), content = r32(); take(32 * r1()); badges.push({ id, number: e.issued + 1 + i, content, seq: 0, owner, rules: rules(e.terms) }) } return { kind: 'issue', id, issued: e.issued, badges } }
    if (k === 3) { const h = head(); r32(); const to = r32(); return { kind: 'transfer', ...h, to, owner: auth() } }
    if (k === 4) { const h = head(); r32(); const s = sale(); return { kind: 'list', ...h, sale: s, owner: auth() } }
    if (k === 5 || k === 7) { const h = head(); r32(); return { kind: k === 5 ? 'unlist' : 'burn', ...h, owner: auth() } }
    if (k === 6) { const h = head(), owner = r32(), s = sale(), to = r32(); r4(); r4(); if (h.rules.royalty) { event(); r32(); r4() } return { kind: 'fill', ...h, owner, sale: s, to, buyer: actor } }
    if (k === 8) { const id = r32(), e = event(), owner = r32(), content = r32(); take(32 * r1()); r4(); return { kind: 'mint', id, issued: e.issued, badges: [{ id, number: e.issued + 1, content, seq: 0, owner, rules: rules(e.terms) }] } }
    if (k === 9) { const a = head(); r32(); const c = head(); r32(); a.owner = auth(); c.owner = auth(); return { kind: 'swap', id: a.id, number: a.number, a, b: c } }
    if (k === 10) { const h = head(); r32(); const dest = r32(); return { kind: 'export', ...h, dest, owner: auth() } }
    if (k === 11) { const id = r32(); event(); return { kind: 'exportEvent', id, dest: r32() } }
    if (k === 12) { const old = r32(), source = r32(); r4(); const e = event(); take(r4()); const id = importedId(source, old); return { kind: 'importEvent', id, event: { ...e, id, from: source } } }
    if (k === 13) { const old = r32(), e = event(); r32(); const number = r4(), owner = r32(), content = r32(); take(32 * r1()); r4(); take(r4()); const id = importedId(e.from, old); return { kind: 'importBadge', id, number, badge: { id, number, content, seq: 0, owner, rules: rules(e.terms) } } }
    if (k === 14) { const id = r32(); event(); r32(); const organizer = r32(), issuer = r32(); r4(); return { kind: 'handOver', id, organizer, issuer } }
    if (k === 15) { const h = head(), owner = r32(); r32(); event(); r32(); return { kind: 'revoke', ...h, owner } }
    if (k === 16) { const h = head(), owner = r32(); r32(); const to = r32(), newContent = r32(); event(); r32(); return { kind: 'amend', ...h, owner, to, newContent } }
    throw new Error('unknown action ' + k)
  }
  const n = r2(), out = []; for (let i = 0; i < n; i++) { const from = p, a = one(); out.push({ ...a, raw: hex(b.slice(from, p)) }) } return out
}

/** The transactions a first read will ask for, many at a time. The indexer only says which ones: what it
 *  leaves out is asked for later, and what it adds is never looked at. */
async function fetchAhead(client, type, parallel = 16) {
  const got = new Map(), all = async hashes => {
    const left = [...new Set(hashes)].filter(h => !got.has(h))
    await Promise.all(Array.from({ length: parallel }, async () => { for (let h; (h = left.pop());) { const r = await client.getTransactionNoCache(h).catch(() => null); if (r?.transaction) got.set(h, r) } }))
  }
  try {
    const own = []; for await (const t of client.findTransactions({ script: type, scriptType: 'type', scriptSearchMode: 'exact', groupByTransaction: true }, 'asc', 200)) own.push(t.txHash)
    await all(own); await all([...got.values()].flatMap(r => r.transaction.inputs.map(i => i.previousOutput.txHash)))
  } catch { /* the walk below asks for them one by one */ }
  return got
}

/** Brings `view` from transaction `known` (null: from nothing) to the shard's live cell. Checks the
 *  tree against the chain at every step. Returns { view, tip, actions, locks } with what happened since
 *  and the locks that paid for it, by hash. */
export async function follow(client, type, view = new View(), known = null) {
  let cell = null; for await (const c of client.findCellsOnChain({ script: type, scriptType: 'type', scriptSearchMode: 'exact', withData: true }, 'asc', 1)) cell = c
  if (!cell) throw new Error('shard not found')
  const ahead = known ? new Map() : await fetchAhead(client, type)
  const locks = new Map(), get = async h => { const r = ahead.get(h) ?? await client.getTransactionNoCache(h); if (!r?.transaction) throw new Error('no transaction ' + h); return r }, chain = []; let h = cell.outPoint.txHash
  while (h !== known) {
    const { transaction: tx } = await get(h); let at = -1, actor = null
    for (const [i, x] of tx.inputs.entries()) { const o = (await get(x.previousOutput.txHash)).transaction.outputs[Number(x.previousOutput.index)]; if (o.type?.eq(type)) at = i; else { actor ??= bytes(o.lock.hash()); locks.set(o.lock.hash(), o.lock) } }
    const out = tx.outputs.findIndex(o => o.type?.eq(type)); chain.push({ h, data: bytes(tx.outputsData[out]), actor, payload: at < 0 ? null : tx.getWitnessArgsAt(at).outputType }); if (at < 0) { if (known) throw new Error('the known transaction is not in the chain'); break } h = tx.inputs[at].previousOutput.txHash
  }
  const v = view.copy(), actions = []
  for (const s of chain.reverse()) { if (s.payload) for (const a of decode(s.payload, s.actor)) { v.apply(a); actions.push({ ...a, tx: s.h }) } if (hex(v.tree.root()) !== hex(s.data.slice(1, 33))) throw new Error('the tree rebuilt is not the one on chain, at ' + s.h); v.heat = s.data[33]; v.txs++ }
  return { view: v, tip: cell.outPoint.txHash, index: Number(cell.outPoint.index), capacity: cell.cellOutput.capacity, lock: cell.cellOutput.lock, actions, locks }
}
