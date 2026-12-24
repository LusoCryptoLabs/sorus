// The gatherer for an app: many people hand over what they signed, or are to get a badge, and it sends all in as few
// transactions as it can. It pays the fees, and cannot change what somebody signed. It is for a server, with a CKB key.
import * as S from '../shard/shard.mjs'
import { Gatherer as Core } from '../shard/gather.mjs'
import { auth, bytes32, ckb, facing, idOf, no, one, only, pairs, saleOf } from './texts.mjs'
import { explain } from './errors.mjs'

const { bytes, ZERO } = S
/** How one badge stands: 'waiting', 'sent', 'done' or 'refused' with `why`. */
class Ticket {
  #t; #end
  constructor(t) { this.#t = t }
  get id() { return this.#t.id }
  get state() { return this.#t.state }
  get why() { return this.#t.why }
  /** Which badge an issue gave. It can still change while the state is 'sent'. */
  get number() { return this.#t.number }
  get hash() { return this.#t.tx }
  /** Itself, when it is done or refused, or the gatherer stopped. */
  get finished() { return (this.#end ??= this.#t.finished.then(() => this)) }
  toJSON() { const { id, state, why, number, hash } = this; return { id, state, why, number, hash } }
}

export class Gatherer {
  #core; #owner; #on = false
  /** `sorus`: a Sorus or Lanes. `signer`: a CKB key that pays the fees; to issue, the organizer's or the issuer's. `each`: the CKB set
   *  apart to pay from, for each shard. `keep`: for how many seconds a finished ticket can still be asked for. */
  constructor(sorus, signer, { each = '200', keep = 3600, onEvent, ...rest } = {}) {
    only(rest, []); const all = sorus?.lanes ?? [sorus]; if (!all[0]?.live) no('input', 'the first argument is a Sorus or Lanes')
    if (typeof signer?.privateKey !== 'string') no('input', 'a gatherer pays with a CKB key: new ccc.SignerCkbPrivateKey(client, key)')
    this.each = ckb(each, 'each'); if (this.each < 10000000000n) no('input', 'each is at least 100 CKB: the cell comes back with the change'); if (!(keep >= 0)) no('input', 'keep is a number of seconds')
    this.shards = all.map(s => s.shard); this.deps = sorus.deps; this.#owner = x => all[0].owner(x)
    this.#core = new Core({ client: sorus.client, signer, lanes: all.map(s => s.live.type), deps: sorus.deps, keep, ...(onEvent && { onEvent }), ...(sorus.lanes && { numberOf: (lane, n) => sorus.number(lane, n) }) })
  }
  /** Sets the CKB apart, in one transaction, reads the shards, and starts. */
  async start() { if (this.#on) no('input', 'it was started'); this.#on = true; try { await this.#core.start(this.each) } catch (e) { this.#on = false; throw explain(e, this.deps) } return this }
  /** Sends nothing more. What it sent may still enter a block, and what waited is not kept. */
  async stop() { if (this.#core.running) await this.#core.stop() }
  /** One badge for an owner, or for each of a list. `once`: somebody who has one, or is waiting for one, gets no other, and the ticket
   *  says the number they have. */
  async issue(id, to, { content, once = false, ...rest } = {}) {
    only(rest, []); this.#ready(); if (typeof once !== 'boolean') no('input', 'once is true or false'); const event = idOf(id), c = content === undefined ? ZERO : bytes32(content), owners = []
    for (const x of one(to)) owners.push(bytes(await this.#owner(x)))
    const r = owners.map(o => this.#hand({ kind: 'issue', id: event, to: o, content: c, once })); return Array.isArray(to) ? r : r[0]
  }
  /** What carry() takes, for as many as there are: a ticket for each. */
  carry(request, signed) {
    this.#ready(); const list = pairs(request, signed, 1e5, 'texts, each with who signed it: two lists of the same length')
    const r = list.map(p => { const { q } = p; if (q.kind === 'swap') no('input', 'a swap is sent with swap()'); const i = this.#intent(p)
      if (q.kind === 'give') return { ...i, kind: 'transfer', to: bytes(q.to) }; if (q.kind === 'sell') return { ...i, kind: 'list', sale: saleOf(q) }; if (q.kind === 'unlist' || q.kind === 'burn') return { ...i, kind: q.kind }
      no('input', 'a text is to give, sell, unlist, burn or swap') }).map(i => this.#hand(i))
    return Array.isArray(request) ? r : r[0]
  }
  /** Two people who both signed, each for the badge of the other. */
  swap(requests, signed) {
    this.#ready(); const list = pairs(requests, signed, 2, 'the two texts of a swap, and who signed each'); if (list.length !== 2 || list.some(({ q }) => q.kind !== 'swap')) no('input', 'the two texts of a swap, and who signed each'); facing(list.map(p => p.q))
    const [a, b] = list.map(p => this.#intent(p)); return this.#hand({ ...a, kind: 'swap', id2: b.id, number2: b.number, seq2: b.seq, auth2: b.auth })
  }
  /** A ticket by its id, or null. */
  ticket(id) { const t = this.#core.tickets.get(id); return t ? this.#show(t) : null }
  /** How many wait, and how each shard is. */
  report() { return this.#core.report() }

  #ready() { if (!this.#core.running || this.#core.stopped) no('input', 'the gatherer is not running: await gatherer.start()') }
  #intent(p) { const { q } = p, lane = q.shard ? this.shards.indexOf(q.shard) : 0; if (lane < 0) no('input', 'this text is for another shard'); return { lane, id: idOf(q.collection), number: q.number, seq: q.changes, auth: auth(p).fields } }
  #hand(i) { return this.#show(this.#core.submit(i)) }
  #show(t) { return new Ticket(t) }
}
