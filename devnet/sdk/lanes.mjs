// One collection over several shards, for more people than one cell can serve. Each shard has a part of it, under the same id,
// and the numbers go round: with 4 shards, 1, 2, 3 and 4 are the first badge of each (SPEC.md, section 11, Lanes).
import { ccc } from '@ckb-ccc/core'
import * as S from '../shard/shard.mjs'
import { Sorus } from './index.mjs'
import { no, numberOf, one, only } from './texts.mjs'

const te = new TextEncoder(), MOST = 64
/** A draft of a shard that is only chosen when the draft is used. */
const later = pick => ({ build: async () => (await pick()).build(), check: async () => (await pick()).check(), send: async o => (await pick()).send(o) })

export class Lanes {
  /** `shards`: their type scripts, always in the same order. They share their scripts, so `deps` serves all. */
  constructor({ client, shards, deps }) {
    if (!Array.isArray(shards) || shards.length < 2 || shards.length > MOST) no('input', `from 2 to ${MOST} shards`)
    const types = shards.map(x => ccc.Script.from(x)); if (types.some(t => t.codeHash !== types[0].codeHash || t.hashType !== types[0].hashType) || new Set(types.map(t => t.args)).size !== types.length) no('input', 'the shards of a collection are different, and have the same scripts')
    this.client = client; this.deps = deps; this.shards = types; this.lanes = types.map(shard => new Sorus({ client, shard, deps })); this.args = types.map(t => t.args); this.turns = Promise.resolve()
  }
  /** Finds the other shards of a collection from one of them. */
  static async of(sorus, id) {
    const c = await sorus.collection(id); if (!c) no('not-found', 'no such collection in this shard'); const { codeHash, hashType, args } = sorus.live.type, all = c.about.lanes
    if (!Array.isArray(all) || all.length < 2 || all.length > MOST || !all.every(x => typeof x === 'string' && /^0x[0-9a-f]{128}$/.test(x)) || new Set(all).size !== all.length || !all.includes(args)) no('not-found', 'this collection is in one shard only')
    const l = new Lanes({ client: sorus.client, deps: sorus.deps, shards: all.map(args => ({ codeHash, hashType, args })) }); await l.collection(id); return l
  }
  /** Where badge `number` is: { lane, number, sorus }, the shard, its number there, and the Sorus of that shard, for any other call. */
  where(number) { const n = numberOf(number) - 1, L = this.lanes.length, lane = n % L; return { lane, number: (n - lane) / L + 1, sorus: this.lanes[lane] } }
  /** The number in the collection of badge `n` of a lane. */
  number(lane, n) { return (n - 1) * this.lanes.length + lane + 1 }

  // ---- reading ----
  /** The collection as one: `max` and `issued` of all. An error when the shards do not agree on it, as when it is not all made yet. */
  async collection(id) {
    const all = await Promise.all(this.lanes.map(s => s.collection(id))); if (all.every(c => !c)) return null
    const first = all.find(Boolean), max = all.reduce((n, c) => n + (c?.max ?? 0), 0), say = c => JSON.stringify([c.about, c.rules], (k, v) => (typeof v === 'bigint' ? String(v) : v))
    if (!all.every((c, i) => c && say(c) === say(first) && c.max === this.#share(max, i)) || JSON.stringify(first.about.lanes) !== JSON.stringify(this.args)) no('not-found', 'the shards do not agree on this collection: it is not all made, or these are not its shards')
    const both = k => (all.every(c => c[k] === first[k]) ? first[k] : null)
    return { ...first, organizer: both('organizer'), issuer: both('issuer'), movedTo: null, max, issued: all.reduce((n, c) => n + c.issued, 0), lanes: all.map(c => ({ max: c.max, issued: c.issued })) }
  }
  async badge(id, number) { const w = this.where(number), b = await w.sorus.badge(id, w.number); return b && { ...b, number } }
  async badgesIn(id) { return this.#gather(s => s.badgesIn(id)) }
  /** What somebody holds of the collections that are made over these shards. */
  async badgesOf(owner) {
    const list = await this.#gather(s => s.badgesOf(owner)), known = new Map()
    for (const id of new Set(list.map(b => b.collection))) known.set(id, await this.collection(id).catch(e => { if (e.code !== 'not-found') throw e }))
    return list.filter(b => known.get(b.collection))
  }
  history(id, number) { const w = this.where(number); return w.sorus.history(id, w.number) }
  picture(id, number) { const w = this.where(number); return w.sorus.picture(id, w.number) }
  /** As in one shard, with `lane`: it is checked against `await lanes.root(proof.lane)`, and says the badge's number in that lane. */
  async proof(id, number) { const w = this.where(number); return { ...await w.sorus.proof(id, w.number), lane: w.lane } }
  root(lane) { return this.#lane(lane).root() }

  // ---- writing ----
  /** Makes the collection in every shard, one transaction after another. When it stops half way, the same call goes on
   *  from there. The options of Sorus.create, without `issue`. */
  async create(signer, { name, max, about = {}, ...rest } = {}, options) {
    if ('issue' in rest) no('input', 'issue after the collection is made'); if (about && 'lanes' in about) no('input', '`lanes` is written by this call')
    if (!Number.isInteger(max) || max < this.lanes.length) no('input', 'max is a whole number, and at least one for each shard')
    const make = i => this.lanes[i].create(signer, { ...rest, name, max: this.#share(max, i), about: { ...about, lanes: this.args } }); make(0)
    const id = S.hex(S.eventId((await signer.getRecommendedAddressObj()).script.hash(), S.H(te.encode('sorus/' + (rest.salt ?? name))))), there = await Promise.all(this.lanes.map(s => s.collection(id))), want = JSON.stringify({ name, ...about, lanes: this.args })
    const rules = ['royalty', 'bound', 'revocable', 'recoverable', 'mutable']
    if (there.some((c, i) => c && (c.max !== this.#share(max, i) || JSON.stringify(c.about) !== want || rules.some(k => c.rules[k] !== (rest[k] ?? (k === 'royalty' ? 0 : false)))))) no('exists', 'you already have a collection with this name, and it is another one')
    if (there.every(Boolean)) no('exists', 'you already have a collection with this name')
    const hashes = []; for (const [i, c] of there.entries()) if (!c) hashes.push((await make(i).send(options)).hash)
    return { collection: id, hashes }
  }
  /** Up to 32 badges, in the shard that has given fewest and has room for them. For more at once there is Gatherer. */
  issue(signer, id, to, { once = false, ...options } = {}) {
    if (typeof once !== 'boolean') no('input', 'once is true or false')
    const pick = async () => {
      const c = await this.collection(id); if (!c) no('not-found', 'no such collection in these shards'); let list = one(to)
      if (once) {
        const has = new Set((await this.badgesIn(id)).map(b => b.owner)), left = []
        for (const x of list) { const o = await this.lanes[0].owner(x && typeof x === 'object' && 'to' in x ? x.to : x); if (!has.has(o)) { has.add(o); left.push(x) } }
        list = left; if (!list.length) no('exists', 'they already have a badge of this collection')
      }
      const room = c.lanes.map(l => l.max - l.issued), fits = [...c.lanes.keys()].filter(i => room[i] >= list.length); if (!fits.length) no('full', `one shard takes a list, and the one with most room has ${Math.max(...room)} left`)
      const lane = fits.reduce((a, i) => (c.lanes[i].issued < c.lanes[a].issued ? i : a))
      return this.#renumber(this.lanes[lane].issue(signer, id, list, options), lane)
    }
    const d = later(pick); if (once) { const { send } = d; d.send = o => { const p = this.turns.then(() => send(o)); this.turns = p.catch(() => {}); return p } } // who has one is looked at in every shard, so these take turns
    return d
  }
  give(signer, id, number, to) { const w = this.where(number); return w.sorus.give(signer, id, w.number, to) }
  sell(signer, id, number, options) { const w = this.where(number); return w.sorus.sell(signer, id, w.number, options) }
  unlist(signer, id, number) { const w = this.where(number); return w.sorus.unlist(signer, id, w.number) }
  buy(signer, id, number, options) { const w = this.where(number); return w.sorus.buy(signer, id, w.number, options) }
  burn(signer, id, number) { const w = this.where(number); return w.sorus.burn(signer, id, w.number) }
  /** The numbers of one call are of one shard: they differ by a multiple of how many shards there are. */
  revoke(signer, id, numbers) { const w = this.#together(numbers); return this.#renumber(w.sorus.revoke(signer, id, w.numbers), w.lane) }
  recover(signer, id, numbers, to) { const w = this.#together(numbers); return this.#renumber(w.sorus.recover(signer, id, w.numbers, to), w.lane) }
  change(signer, id, numbers, what) {
    const list = one(numbers), each = list.some(x => x && typeof x === 'object'), w = this.#together(each ? list.map(x => x?.number) : list)
    return this.#renumber(w.sorus.change(signer, id, each ? list.map((x, i) => ({ ...x, number: w.numbers[i] })) : w.numbers, what), w.lane)
  }
  /** Sorus.handOver in every shard, one transaction after another. The same call goes on after it stops half way. */
  async handOver(signer, id, { to, issuer, ...rest } = {}, options) {
    only(rest, []); const c = await this.collection(id); if (!c) no('not-found', 'no such collection in these shards')
    const next = to && await this.lanes[0].owner(to), who = issuer && await this.lanes[0].owner(issuer), hashes = []
    for (const s of this.lanes) { const now = await s.collection(id); if ((!next || now.organizer === next) && (issuer === undefined || now.issuer === (who || null))) continue; hashes.push((await s.handOver(signer, id, { to, issuer }).send(options)).hash) }
    if (!hashes.length) no('input', 'this changes nothing: the organizer and the issuer are these already'); return { hashes }
  }
  /** As Sorus.text. It says the badge's number in its shard. Two badges are swapped when they are in one shard. */
  async text(kind, id, number, options = {}) {
    const w = this.where(number); if (kind !== 'swap' || !options.for) return w.sorus.text(kind, id, w.number, options)
    const x = this.where(options.for.number); if (x.lane !== w.lane) no('input', `badges ${number} and ${options.for.number} are in different shards, and cannot be swapped`)
    return w.sorus.text(kind, id, w.number, { ...options, for: { ...options.for, number: x.number } })
  }
  carry(signer, request, signed) { return this.#of(request).carry(signer, request, signed) }
  swap(signer, request, signed) { return this.#of(request).swap(signer, request, signed) }

  #lane(n) { return this.lanes[n] ?? no('input', `a lane is a number from 0 to ${this.lanes.length - 1}`) }
  #share(max, i) { return Math.floor((max - 1 - i) / this.lanes.length) + 1 }
  #of(request) { const all = new Set(one(request).map(q => q?.shard)); return (all.size === 1 && this.lanes.find(s => all.has(s.shard))) || no('input', 'the texts of one transaction are all for one of these shards') }
  #together(numbers) { const all = one(numbers).map(n => this.where(n)); if (!all.length || all.some(w => w.lane !== all[0].lane)) no('input', 'the badges of one call are in one shard: with these shards their numbers differ by a multiple of ' + this.lanes.length); return { ...all[0], numbers: all.map(w => w.number) } }
  /** The same draft, with the numbers of the collection in what it gives. */
  #renumber(d, lane) { const { make } = d, n = x => this.number(lane, x); d.make = async (...a) => { const r = await make(...a), o = r.out; return { ...r, out: { ...o, numbers: o.numbers.map(n), ...(o.issued && { issued: o.issued.map(x => ({ ...x, number: n(x.number) })) }) } } }; return d }
  async #gather(f) { return (await Promise.all(this.lanes.map(async (s, i) => (await f(s)).map(b => ({ ...b, number: this.number(i, b.number) }))))).flat().sort((a, b) => a.number - b.number) }
}
