// Follows one shard with nothing but a CKB node, and answers what it holds with proofs. The steps it
// has read are kept in a file, so a restart asks the node only for what is new.
import { appendFileSync, closeSync, existsSync, openSync, readSync, truncateSync, writeFileSync } from 'node:fs'
import { ccc } from '@ckb-ccc/core'
import * as S from '../shard/shard.mjs'
import { decode, View } from '../shard/read.mjs'

const { hex, bytes } = S, at_ = (id, n) => hex(id) + ':' + n
const KINDS = ['issue', 'mint', 'transfer', 'list', 'unlist', 'fill', 'burn', 'swap', 'export', 'importBadge', 'revoke', 'amend']
const same = (a, b) => a.code_hash === b.code_hash && a.hash_type === b.hash_type && a.args === b.args
const script = s => ({ code_hash: s.codeHash ?? s.code_hash, hash_type: s.hashType ?? s.hash_type, args: s.args })
const h = n => '0x' + BigInt(n).toString(16)
/** How far back a change of the chain is undone in place. A deeper one reads the shard again. */
const KEEP = 200, MOST = 100

/** The lines of a file of any size, each with where it ends. A last line cut short is an error. */
function* linesOf(file) {
  const fd = openSync(file, 'r'), some = Buffer.alloc(1 << 20); let left = Buffer.alloc(0), end = 0
  try {
    for (let n; (n = readSync(fd, some)) > 0;) { let b = Buffer.concat([left, some.subarray(0, n)]); for (let i; (i = b.indexOf(10)) >= 0; b = b.subarray(i + 1)) { end += i + 1; yield [b.toString('utf8', 0, i), end] } left = b }
    if (left.length) throw new Error('cut short')
  } finally { closeSync(fd) }
}

export class Node {
  constructor(url, { batch = 40, parallel = 6 } = {}) { Object.assign(this, { url, batch, parallel }) }
  async #post(body) {
    for (let i = 0; ; i++) try {
      const r = await fetch(this.url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(60000) })
      if (!r.ok) throw new Error('the node answered ' + r.status); return await r.json()
    } catch (e) { if (i === 4) throw e; await new Promise(k => setTimeout(k, 500 * 2 ** i)) }
  }
  async ask(method, params) { const r = await this.#post({ id: 1, jsonrpc: '2.0', method, params }); if (r.error) throw new Error(method + ': ' + r.error.message); return r.result }
  /** The transactions of these hashes, in their order. */
  async transactions(hashes) {
    const out = new Array(hashes.length); let next = 0
    const work = async () => {
      for (let from; (from = next) < hashes.length;) {
        next += this.batch; const some = hashes.slice(from, next)
        const r = await this.#post(some.map((x, id) => ({ id, jsonrpc: '2.0', method: 'get_transaction', params: [x] })))
        for (const x of r) { if (!x.result?.transaction) throw new Error('no transaction ' + some[x.id]); out[from + x.id] = x.result.transaction }
      }
    }
    await Promise.all(Array.from({ length: this.parallel }, work)); return out
  }
}

/** A Map that can go back: every change is noted while there is somewhere to note it. */
class Noted extends Map {
  constructor(notes, moved) { super(); this.notes = notes; this.moved = moved }
  set(k, v) { if (!this.notes) return super.set(k, v); const old = this.get(k); this.notes.now?.push([this, k, old]); this.moved?.(k, old, v); return super.set(k, v) }
  back(k, old) { this.moved?.(k, this.get(k), old); if (old === undefined) this.delete(k); else super.set(k, old) }
}

export class Reader {
  /** node: a Node. type: the shard's type script. file: where its steps are kept, or null. */
  constructor(node, type, file = null) { Object.assign(this, { node, type: script(type), file }); this.shard = ccc.Script.from({ codeHash: this.type.code_hash, hashType: this.type.hash_type, args: this.type.args }).hash(); this.#clear() }
  #clear() {
    this.notes = { now: null }; this.undo = []; this.steps = []; this.ends = []; this.byOwner = new Map(); this.past = new Map()
    this.view = new View(); this.view.events = new Noted(this.notes); this.view.badges = new Noted(this.notes, (k, old, now) => this.#index(k, old, now))
  }
  #index(k, old, now) {
    const a = old && live(old) && hex(old.owner), b = now && live(now) && hex(now.owner); if (a === b) return
    if (a) { const s = this.byOwner.get(a); s.delete(k); if (!s.size) this.byOwner.delete(a) }
    if (b) (this.byOwner.get(b) ?? this.byOwner.set(b, new Set()).get(b)).add(k)
  }
  /** One transaction of the shard. The root is looked at by the caller, once for many. */
  #apply(s, keep) {
    const n = this.steps.length, tree = this.view.tree, heat = this.view.heat, before = []; this.notes.now = keep ? before : null
    const add = (id, number, kind) => { const k = at_(id, number), l = this.past.get(k), x = n * 16 + KINDS.indexOf(kind); if (l) l.push(x); else this.past.set(k, [x]) }
    try {
      if (s.payload) for (const a of decode(s.payload, bytes(s.actor))) {
        this.view.apply(a)
        if (a.kind === 'swap') { add(a.a.id, a.a.number, 'swap'); add(a.b.id, a.b.number, 'swap') } else if (a.badges) for (const b of a.badges) add(b.id, b.number, a.kind); else if (a.number) add(a.id, a.number, a.kind)
      }
    } finally { this.notes.now = null }
    this.view.heat = parseInt(s.data.slice(68, 70), 16); this.steps.push(s.payload ? { ...s, payload: null } : s)
    if (keep) { this.undo.push({ tree, heat, before }); if (this.undo.length > KEEP) this.undo.shift() }
  }
  #back() {
    const u = this.undo.pop(), n = this.steps.length - 1; this.steps.pop(); this.view.tree = u.tree; this.view.heat = u.heat
    for (const [m, k, old] of u.before.reverse()) { m.back(k, old); if (m === this.view.badges) { const l = this.past.get(k); while (l?.length && l.at(-1) >= n * 16) l.pop(); if (l && !l.length) this.past.delete(k) } }
  }
  #check() { const s = this.steps.at(-1); if (s && hex(this.view.tree.root()) !== '0x' + s.data.slice(4, 68)) throw new Error('the tree is not the one on chain, at ' + s.tx) }

  /** The steps kept from the last run. A file that does not lead to its own root is not used. */
  open() {
    if (!this.file || !existsSync(this.file)) return this
    try {
      let first = true, held = [] // the last ones are applied so that they can be undone
      const go = (l, keep) => this.#apply(JSON.parse(l), keep)
      for (const [l, end] of linesOf(this.file)) { this.ends.push(end); if (first) { if (l !== this.shard) throw new Error('of another shard'); first = false; continue } held.push(l); if (held.length > 2 * KEEP) { for (const x of held.splice(0, KEEP)) go(x, false) } }
      if (first) throw new Error('empty'); held.forEach(l => go(l, true)); this.#check()
    } catch (e) { console.error('the steps kept are read again:', e.message); this.#clear(); this.#start() }
    return this
  }
  /** Goes on to the live cell. Returns whether anything changed. */
  sync() { return (this.busy ??= this.#sync().finally(() => { this.busy = null })) }
  async #sync() {
    const cells = await this.node.ask('get_cells', [{ script: this.type, script_type: 'type', script_search_mode: 'exact', with_data: true }, 'asc', '0x1']), cell = cells.objects[0]
    if (!cell) throw new Error('the node has no live cell of this shard')
    const tip = this.steps.at(-1); if (tip?.tx === cell.out_point.tx_hash) { this.seen = Date.now(); return false }
    // every transaction of the shard, a little before the last one known: what is no longer there was undone
    const from = tip ? Math.max(0, tip.block - 100) : 0, list = []
    for (let after = null; ;) {
      const r = await this.node.ask('get_transactions', [{ script: this.type, script_type: 'type', script_search_mode: 'exact', group_by_transaction: true, filter: { block_range: [h(from), '0xffffffffffffffff'] } }, 'asc', '0x1f4', ...(after ? [after] : [])])
      list.push(...r.objects); after = r.last_cursor; if (r.objects.length < 500) break
    }
    const blocks = new Map(list.map(x => [x.tx_hash, Number(x.block_number)])); 
    while (this.steps.length && !blocks.has(this.steps.at(-1).tx)) { if (!this.undo.length) { this.#clear(); this.#start(); return this.#sync() } this.#back() }
    const known = new Set(); for (let i = this.steps.length - 1; i >= 0 && this.steps[i].block >= from; i--) known.add(this.steps[i].tx)
    const fresh = list.filter(x => !known.has(x.tx_hash)), big = fresh.length > KEEP
    for (let i = 0; i < fresh.length; i += 2000) {
      const part = fresh.slice(i, i + 2000), txs = await this.node.transactions(part.map(x => x.tx_hash)), steps = this.#steps(part, txs, blocks)
      const payers = steps.map(s => s.pay).filter(Boolean), paid = new Map((await this.node.transactions([...new Set(payers.map(p => p.tx_hash))])).map(t => [t.hash, t]))
      const mark = this.steps.length
      try {
        for (const [k, { pay, ...s }] of steps.entries()) {
          if (pay) { const l = paid.get(pay.tx_hash).outputs[Number(pay.index)].lock; s.actor = ccc.Script.from({ codeHash: l.code_hash, hashType: l.hash_type, args: l.args }).hash() }
          this.#apply(s, !big || i + k >= fresh.length - KEEP); steps[k] = s
        }
        this.#check()
      } catch (e) { this.#clear(); this.open(); throw e } // the file still holds the last good state
      this.#cut(mark); if (this.file) this.#write(steps)
    }
    this.#cut(this.steps.length)
    this.seen = Date.now(); return true
  }
  /** What each transaction did to the shard, checked to follow from the one before. */
  #steps(part, txs, blocks) {
    let prev = this.steps.at(-1)?.tx ?? null
    return txs.map((t, i) => {
      const cells = part[i].cells, input = cells.find(c => c[0] === 'input'), output = cells.find(c => c[0] === 'output')
      if (!output) throw new Error('the shard ends at ' + t.hash)
      const at = input ? Number(input[1]) : -1, was = at < 0 ? null : t.inputs[at].previous_output.tx_hash
      if (was !== prev) throw new Error('a transaction of the shard is missing before ' + t.hash); prev = t.hash
      const o = Number(output[1]); if (!same(t.outputs[o].type, this.type)) throw new Error('not the shard, at ' + t.hash)
      return { tx: t.hash, block: blocks.get(t.hash), index: o, data: t.outputs_data[o], payload: at < 0 ? null : ccc.WitnessArgs.fromBytes(t.witnesses[at]).outputType, actor: null, pay: at < 0 ? null : t.inputs.find((_, k) => k !== at).previous_output }
    })
  }
  // the file: the shard's hash, then a line for each step. `ends` says where each line ends.
  #start() { if (this.file) { writeFileSync(this.file, this.shard + '\n'); this.ends = [this.shard.length + 1] } }
  #cut(n) { if (!this.file) return; if (!this.ends.length) this.#start(); if (this.ends.length > n + 1) { this.ends.length = n + 1; truncateSync(this.file, this.ends[n]) } }
  #write(steps) { const l = steps.map(s => JSON.stringify(s) + '\n'); appendFileSync(this.file, l.join('')); for (const x of l) this.ends.push(this.ends.at(-1) + x.length) }

  // ---- answers: plain JSON, each with the root it was made for and one proof of everything in it ----
  #at() { const s = this.steps.at(-1); if (!s) throw new Error('nothing read yet'); return { shard: this.shard, tx: s.tx, index: s.index, block: s.block, root: '0x' + s.data.slice(4, 68), heat: this.view.heat } }
  #answer(badges, events, more = {}) {
    const keys = [...badges.map(b => S.badgeKey(b.id, b.number)), ...events.map(e => S.eventKey(e.id))]
    return { at: this.#at(), ...more, stickers: badges.map(b => this.#badge(b)), collections: events.map(plain), proof: keys.length ? hex(this.view.tree.proof(keys)) : null }
  }
  #badge(b) {
    const past = this.past.get(at_(b.id, b.number)) ?? [], first = past[0]
    return { ...plain(b), state: b.revoked ? 'revoked' : b.burned ? 'burned' : b.gone ? 'exported' : 'live', issuedIn: first === undefined ? null : this.steps[Math.floor(first / 16)].tx }
  }
  about() { return { at: this.#at(), type: this.type, collections: this.view.events.size, stickers: this.view.badges.size, owners: this.byOwner.size, transactions: this.steps.length - 1, read: new Date(this.seen ?? 0).toISOString() } }
  /** The stickers of an owner (the hash of a lock, or of a key), a page at a time. */
  owner(owner, after = 0) {
    const all = [...(this.byOwner.get(owner) ?? [])], page = all.slice(after, after + MOST).map(k => this.view.badges.get(k)), ids = [...new Set(page.map(b => hex(b.id)))]
    return this.#answer(page, ids.map(i => this.view.events.get(i)), { owner, total: all.length, next: after + MOST < all.length ? after + MOST : null })
  }
  collection(id) { const e = this.view.events.get(id); return e ? this.#answer([], [e]) : null }
  /** One sticker, its collection, and every transaction that changed it. A number never issued is shown absent. */
  sticker(id, number) {
    const e = this.view.events.get(id), b = this.view.badge(id, number); if (!e || !b) return null
    return { ...this.#answer([b], [e]), history: this.past.get(at_(id, number)).map(x => ({ kind: KINDS[x % 16], tx: this.steps[Math.floor(x / 16)].tx, block: this.steps[Math.floor(x / 16)].block })) }
  }
  /** The proof of one sticker alone: the one a transaction that moves it carries. */
  proof(id, number) { return { at: this.#at(), proof: hex(this.view.tree.proof([S.badgeKey(id, number)])) } }
  collections(after = 0) { const all = [...this.view.events.values()], page = all.slice(after, after + MOST); return this.#answer([], page, { total: all.length, next: after + MOST < all.length ? after + MOST : null }) }
}
const live = b => !b.burned && !b.revoked && !b.gone
/** Bytes as hex, and amounts as text. */
function plain(x) {
  if (typeof x === 'bigint') return x.toString(); if (x instanceof Uint8Array) return hex(x); if (Array.isArray(x)) return x.map(plain)
  return x && typeof x === 'object' ? Object.fromEntries(Object.entries(x).filter(([, v]) => v !== undefined).map(([k, v]) => [k, plain(v)])) : x
}
