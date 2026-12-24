// A made-up chain with one shard on it, answering the four questions a reader asks a node. For the tests.
import { randomBytes } from 'node:crypto'
import { ccc } from '@ckb-ccc/core'
import * as S from '../shard/shard.mjs'
import { Tree } from '../shard/smt.mjs'

const { act, hex, ZERO } = S, r32 = () => new Uint8Array(randomBytes(32)), some = a => a[Math.floor(Math.random() * a.length)]
export const TYPE = { codeHash: '0x' + 'a1'.repeat(32), hashType: 'type', args: '0x' + 'b2'.repeat(64) }
const type = { code_hash: TYPE.codeHash, hash_type: 'type', args: TYPE.args }
const lockOf = n => ({ code_hash: '0x' + 'c3'.repeat(32), hash_type: 'type', args: hex(S.u32(n)) })
export const ownerOf = n => { const l = lockOf(n); return S.bytes(ccc.Script.from({ codeHash: l.code_hash, hashType: l.hash_type, args: l.args }).hash()) }

export class Chain {
  constructor(people = 20) { this.people = Array.from({ length: people }, (_, i) => i); this.steps = []; this.asked = 0; this.state = { tree: new Tree(), events: new Map(), badges: new Map() }; this.put([], 0) }
  /** Puts a transaction with these actions by person `who` on top. */
  put(acts, who = 0) {
    const before = this.state, s = { ...before, events: new Map(before.events), badges: new Map(before.badges) }, a = S.batch(acts.map(x => x.act)), last = this.steps.at(-1)
    const proof = acts.length ? before.tree.proof(a.changes.map(c => c[0])) : null; for (const [k, v] of a.changes) s.tree = s.tree.set(k, v); for (const x of acts) x.then(s)
    const pay = hex(r32()), hash = hex(r32()), root = s.tree.root(), w = last ? hex(ccc.WitnessArgs.from({ outputType: hex(ccc.bytesConcat(a.fields, proof)) }).toBytes()) : '0x'
    const inputs = [{ previous_output: { tx_hash: pay, index: '0x0' } }, ...(last ? [{ previous_output: { tx_hash: last.hash, index: '0x0' } }] : [])]
    this.steps.push({ hash, block: (last?.block ?? 99) + (Math.random() < 0.5 ? 1 : 0) + (last ? 0 : 1), before, tx: { hash, inputs, outputs: [{ capacity: '0x1', lock: lockOf(9999), type }], outputs_data: [S.cellData(root, this.steps.length % 256)], witnesses: ['0x', w] }, pay: { hash: pay, inputs: [], outputs: [{ capacity: '0x1', lock: lockOf(who), type: null }], outputs_data: ['0x'], witnesses: [] } })
    this.state = s
  }
  /** The last n transactions never happened. */
  undo(n) { for (let i = 0; i < n; i++) this.state = this.steps.pop().before }
  /** One or more actions by anyone, of the kinds a shard sees most. */
  random() {
    const s = this.state, who = some(this.people), me = ownerOf(who), mine = [...s.badges.values()].filter(b => !b.end && hex(b.owner) === hex(me)), b = some(mine), e = some([...s.events.values()]), to = ownerOf(some(this.people)), key = x => hex(x.id) + ':' + x.number
    const set = (x, n) => ({ act: x, then: t => t.badges.set(key(n), n) }), k = Math.random()
    if (!e || k < 0.05) { const x = act.create(me, r32(), 1000, { ...S.TERMS, open: true, royalty: 100, revocable: Math.random() < 0.3 }, S.bytes(Buffer.from(JSON.stringify({ name: 'c' + s.events.size })))); return this.put([{ act: x, then: t => t.events.set(hex(x.event.id), x.event) }], who) }
    if (!b || k < 0.4) {
      const n = 1 + Math.floor(Math.random() * 5), items = Array.from({ length: n }, () => ({ to: ownerOf(some(this.people)), content: r32() }))
      return this.put([{ act: act.issue(e, items), then: t => { items.forEach((i, j) => t.badges.set(hex(e.id) + ':' + (e.issued + 1 + j), { id: e.id, number: e.issued + 1 + j, content: i.content, seq: 0, owner: i.to, rules: S.rulesOf(e.terms) })); t.events.set(hex(e.id), { ...e, issued: e.issued + n }) } }], who)
    }
    if (b.sale) return this.put([Math.random() < 0.5 ? set(act.unlist(b), S.moved(b, b.owner)) : set(act.fill(to, b, { event: s.events.get(hex(b.id)) }), S.moved(b, to))], who)
    if (k < 0.7) return this.put([set(act.transfer(b, to), S.moved(b, to))], who)
    if (k < 0.8) { const x = S.fixed(me, 500n); return this.put([set(act.list(b, x), S.moved(b, b.owner, x))], who) }
    if (k < 0.85) { const d = r32(); return this.put([set(act.export(b, d), { ...b, gone: d, end: true })], who) }
    if (k < 0.9) return this.put([set(act.revoke(b, s.events.get(hex(b.id))), { ...b, end: true })], who)
    return this.put([set(act.burn(b), { ...b, end: true })], who)
  }
  // ---- the node ----
  async ask(method, [q, , , after]) {
    const at = i => ({ tx_hash: this.steps[i].hash, index: '0x0' })
    if (method === 'get_cells') return { objects: [{ out_point: at(this.steps.length - 1) }] }
    const from = Number(q.filter.block_range[0]), all = this.steps.filter(s => s.block >= from).map(s => ({ tx_hash: s.hash, block_number: '0x' + s.block.toString(16), cells: [...(s === this.steps[0] ? [] : [['input', '0x1']]), ['output', '0x0']] })), start = after ? Number(after) : 0
    return { objects: all.slice(start, start + 500), last_cursor: '0x' + (start + 500).toString(16) }
  }
  async transactions(hashes) { this.asked += hashes.length; const all = this.known ??= new Map(); for (const s of this.steps) if (!all.has(s.hash)) { all.set(s.hash, s.tx); all.set(s.pay.hash, s.pay) } return hashes.map(h => all.get(h)) }
}
