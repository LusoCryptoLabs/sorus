// One shard of the shard as it is now, and the transaction around its cell. Used by the site and by
// the testnet trial. It reads, and prepares; whoever calls it signs and sends.
import { ccc } from '@ckb-ccc/core'
import * as S from './shard.mjs'
import { follow } from './read.mjs'
import { codeDeps } from './code.mjs'

const { hex, bytes } = S, name = (id, n) => hex(id) + ':' + n
export class Live {
  /** type: the shard's type script. deps: the cell deps of its scripts. */
  constructor(client, type, deps) { Object.assign(this, { client, type: ccc.Script.from(type), deps, now: null, locks: new Map(), makers: new Map() }); this.id = bytes(this.type.hash()) }

  /** The shard at its live cell. Goes on from the last read, and starts again if the chain went back. */
  load() { return (this.reading ??= this.#load().finally(() => { this.reading = null })) }
  async #load() {
    const old = this.now; let r, from = old
    try { r = await follow(this.client, this.type, old?.view, old?.tip ?? null) } catch (e) { if (!old) throw e; from = null; r = await follow(this.client, this.type) }
    for (const [h, l] of r.locks) this.locks.set(h, l)
    if (from && r.tip === from.tip) return from
    const history = new Map(from?.history), issuedIn = new Map(from?.issuedIn)
    const add = (id, n, what) => history.set(name(id, n), [...(history.get(name(id, n)) ?? []), what])
    for (const a of r.actions) {
      if (a.kind === 'create') this.makers.set(hex(a.id), hex(a.event.organizer)) // an id comes from who made it, so this never changes
      if (a.kind === 'swap') { for (const b of [a.a, a.b]) add(b.id, b.number, { kind: 'swap', tx: a.tx }); continue }
      if (a.kind === 'importBadge') { add(a.id, a.number, { kind: 'import', tx: a.tx }); continue }
      for (const b of a.badges ?? []) { add(b.id, b.number, { kind: a.kind, tx: a.tx }); issuedIn.set(name(b.id, b.number), a.tx) }
      if (a.kind === 'amend' && hex(a.newContent) !== hex(a.content)) issuedIn.set(name(a.id, a.number), a.tx) // where its content was last written
      if (a.number) add(a.id, a.number, { kind: a.kind, tx: a.tx, price: a.sale?.start })
    }
    const at = await this.client.getTransaction(r.tip), head = at.blockHash ? await this.client.getHeaderByHash(at.blockHash) : null
    if (!head) throw new Error('the last update is not in a block yet')
    this.now = { ...r, history, issuedIn, born: Number(head.number), header: { hash: head.hash, t: Math.floor(Number(head.timestamp) / 1000) } }
    return this.now
  }

  /** What a sender needs for `acts` on the state `r`: plain values, so a page can take them as JSON.
   *  pay: [{ lock, amount }], the outputs after the shard's. timed: a price or a text looks at the clock. */
  async prepare(r, acts, { pay = [], timed = false } = {}) {
    const a = S.batch([acts].flat()), tip = Number(await this.client.getTip())
    const proof = r.view.tree.proof(a.changes.map(c => c[0])); let next = r.view.tree; for (const [k, v] of a.changes) next = next.set(k, v)
    // blocks of rest the node accepts: at least the next block, at most the cell's real age
    const rest = Math.max(1, Math.min(tip - r.born, 120)), { heat, toll } = S.heatAfter(r.view.heat, rest)
    return {
      // with the cell it spends, so a page does not fetch the whole transaction that made it
      input: { previousOutput: { txHash: r.tip, index: r.index }, cellOutput: { lock: r.lock, type: this.type, capacity: r.capacity.toString() }, outputData: S.cellData(r.view.tree.root(), r.view.heat) }, since: (0x80n << 56n | BigInt(rest)).toString(),
      output: { lock: r.lock, type: this.type, capacity: (r.capacity + toll).toString() }, data: S.cellData(next.root(), heat),
      action: hex(ccc.bytesConcat(a.fields, proof)), deps: await codeDeps(this.client, this.deps), headers: timed ? [r.header.hash] : [], pay: pay.map(p => ({ lock: p.lock, amount: p.amount.toString() })), toll: toll.toString(),
    }
  }
}
export function toTx(b) {
  const tx = ccc.Transaction.from({ inputs: [{ previousOutput: b.input.previousOutput, since: BigInt(b.since) }], outputs: [{ ...b.output, capacity: BigInt(b.output.capacity) }], outputsData: [b.data], headerDeps: b.headers })
  for (const p of b.pay) tx.addOutput({ lock: p.lock, capacity: BigInt(p.amount) })
  tx.addCellDeps(...b.deps); tx.setWitnessArgsAt(0, ccc.WitnessArgs.from({ outputType: b.action })); return tx
}
/** The payments of a sale in CKB at `price`: the seller's part and the organizer's royalty. A cell
 *  cannot hold less than its own size, so a smaller royalty is topped up by the buyer. */
export function payments(price, royalty, seller, organizer) {
  const least = l => BigInt(8 + 33 + bytes(l.args).length) * 100000000n, part = price * BigInt(royalty) / 10000n
  const pay = (lock, amount) => ({ lock, amount: amount < least(lock) ? least(lock) : amount })
  return part ? [pay(seller, price - part), pay(organizer, part)] : [pay(seller, price)]
}

/** The key fields of a passkey from what a wallet returns: { publicKey, message, signature }. */
export function passkeyFields(k, until, p256) {
  const raw = x => (x.startsWith('0x') ? bytes(x) : Uint8Array.from(atob(x.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0))), pub = bytes(k.publicKey.startsWith('0x') ? k.publicKey : '0x' + k.publicKey)
  if (pub.length !== 64) throw new Error('this wallet key is not a P-256 passkey (' + pub.length + ' bytes)')
  const msg = raw(k.message); let sig = raw(k.signature); if (sig.length !== 64) sig = p256.Signature.fromBytes(sig, 'der').toBytes('compact')
  const hash = bytes(ccc.hashCkb(pub)).slice(0, 20), ad = msg.slice(0, 37), cd = msg.slice(37)
  return { owner: S.keyOwner(hash, 1), fields: S.signed(1, until, ccc.bytesConcat(hash, S.u16(ad.length), ad, S.u16(cd.length), cd, pub, sig)), clientData: new TextDecoder().decode(cd) }
}
