// Sorus for an app: read badges, and make, give, sell and burn them. The rules are in SPEC.md; this
// file only puts the builders of ../shard behind a few calls. Nothing is signed or sent before
// `check()` or `send()` is called on what a method returns.
import { ccc } from '@ckb-ccc/core'
import { p256 } from '@noble/curves/nist.js'
import { secp256k1 } from '@noble/curves/secp256k1.js'
import { sha256 } from '@noble/hashes/sha2.js'
import * as S from '../shard/shard.mjs'
import { Live, toTx, payments } from '../shard/live.mjs'
import { codeDeps } from '../shard/code.mjs'
import { ask as askReaders, check } from '../reader/check.mjs'
import { SorusError, explain, unsigned, LOST, NET } from './errors.mjs'
import { auth, bytes32, ckb, facing, idOf, no, numberOf, one, only, pairs, priceOf, signing } from './texts.mjs'
import testnet from '../shard/testnet-v3.json' with { type: 'json' }

export { S as raw, SorusError }
export { Lanes } from './lanes.mjs'
export { Gatherer } from './gather.mjs'
const { act, hex, bytes, ZERO, same } = S, te = new TextEncoder(), RATE = 1000n
const PICTURES = ['image/png', 'image/jpeg', 'image/webp', 'image/avif', 'image/gif'], ROOM = 480000 // a node takes 512,000 bytes in a transaction
const pause = ms => new Promise(r => setTimeout(r, ms))
const HIDDEN = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu // characters nobody sees, with which one name passes for another
const DID = { transfer: 'give', list: 'sell', fill: 'buy', amend: 'change' } // the names of SPEC.md, as the calls here say them
// what a signed text adds to the work of a transaction, measured, and the bytes a cycle counts for when a node puts them in order
const CYCLES = { base: 3e6, key: 5.6e6, passkey: 16.2e6 }, WEIGHT = 0.000170571386
const PLAIN = { scriptLenRange: [0, 1], outputDataLenRange: [0, 1] } // cells with CKB and nothing else

/** The owner a passkey is: its P-256 public key, 64 bytes (x then y). It needs no CKB and no cell. */
export function passkeyOwner(publicKey) { const pub = bytes(ccc.hexFrom(publicKey)); if (pub.length !== 64) no('input', 'a passkey is 64 bytes, x then y'); return hex(S.keyOwner(bytes(ccc.hashCkb(pub)).slice(0, 20), 1)) }
/** The owner a plain CKB key is: its compressed public key, 33 bytes. */
export function keyOwner(publicKey) { const pub = bytes(ccc.hexFrom(publicKey)); if (pub.length !== 33) no('input', 'a CKB key is 33 bytes, compressed'); return hex(S.keyOwner(bytes(ccc.hashCkb(pub)).slice(0, 20), 0)) }

export class Sorus {
  /** `shard` is the type script of a shard and `deps` the cell deps of its scripts. A dep with the `type` of its cell is
   *  looked up each time, so a script replaced in place is found where it is. */
  constructor({ client, shard, deps }) { this.client = client; this.deps = deps; this.live = new Live(client, shard, deps); this.shard = hex(this.live.id); this.turns = Promise.resolve() }
  /** The public testnet shard. Anyone can make a collection there. */
  static testnet(client = new ccc.ClientPublicTestnet({ url: 'https://testnet.ckb.dev/' })) { return new Sorus({ client, shard: testnet.shard, deps: testnet.deps }) }

  // ---- reading: every answer comes from the chain, rebuilt and compared with the root in the live cell ----
  /** An owner as 32 bytes: from an address, a lock script, or what passkeyOwner and keyOwner give. */
  async owner(x) {
    if (typeof x === 'string' && !x.startsWith('0x')) return hex((await this.#lock(x)).hash())
    if (x && typeof x === 'object' && 'codeHash' in x) return ccc.Script.from(x).hash()
    let b; try { b = bytes(x) } catch { /* below */ } if (b?.length !== 32) no('input', 'an owner is an address, a lock script or 32 bytes'); return hex(b)
  }
  async collections(organizer) { const { view } = await this.#read(), me = organizer && await this.owner(organizer); return [...view.events.values()].filter(e => !me || hex(e.organizer) === me).map(show) }
  async collection(id) { const e = (await this.#read()).view.events.get(hex(idOf(id))); return e ? show(e) : null }
  async badge(id, number) { const b = (await this.#read()).view.badge(idOf(id), numberOf(number)); return b ? tell(b) : null }
  /** The badges somebody holds now. Anyone can give anyone a badge, so an app shows the collections it knows, and the rest apart. */
  async badgesOf(owner) { const o = await this.owner(owner); return [...(await this.#read()).view.badges.values()].filter(b => hex(b.owner) === o).map(tell).filter(b => b.state === 'live') }
  /** Those a collection issued, with `state` for each. */
  async badgesIn(id) { const i = idOf(id); return [...(await this.#read()).view.badges.values()].filter(b => same(b.id, i)).map(tell) }
  /** What happened to a badge, oldest first: { action, hash }, with the transaction of each. */
  async history(id, number) { const r = await this.#read(), b = r.view.badge(idOf(id), numberOf(number)); if (!b) no('not-found', `no badge ${number} in this collection`); return (r.history.get(hex(b.id) + ':' + b.number) ?? []).map(x => ({ action: DID[x.kind] ?? x.kind, hash: x.tx })) }
  /** The picture a badge has, { type, data }, checked against its content. Null when it has none on chain, or
   *  when what is there does not say it is a picture. */
  async picture(id, number) {
    const r = await this.#read(), b = r.view.badge(idOf(id), numberOf(number)); if (!b) no('not-found', `no badge ${number} in this collection`)
    const tx = r.issuedIn.get(hex(b.id) + ':' + b.number), at = tx && await this.#ask(() => this.client.getTransaction(tx)), f = at && S.readFile(at.transaction.witnesses, b.content)
    return f && PICTURES.includes(f.mime) ? { type: f.mime, data: f.data } : null
  }
  /** The root in the shard's live cell, read from the chain now. A proof is checked against it. */
  async root() { return '0x' + (await this.#ask(() => this.#cell())).outputData.slice(4, 68) }
  async #cell() { for await (const c of this.client.findCellsOnChain({ script: this.live.type, scriptType: 'type', scriptSearchMode: 'exact', withData: true }, 'asc', 1)) return c; no('not-found', 'this shard is not on the chain this client reads') }
  #read() { return this.#ask(() => this.live.load()) }
  /** What a node is asked, with its failures told as every other. */
  async #ask(f) { try { return await f() } catch (e) { throw explain(e, this.deps) } }
  /** A badge and its collection as they are now, with a proof anyone can check with verify(). Plain JSON. */
  async proof(id, number) {
    const { view } = await this.#read(), b = view.badge(idOf(id), numberOf(number)); if (!b) no('not-found', `no badge ${number} in this collection`)
    const e = view.events.get(hex(b.id))
    return { badge: plain({ ...b, state: stateOf(b) }), collection: plain(e), proof: hex(view.tree.proof([S.badgeKey(b.id, b.number), S.eventKey(b.id)])), root: hex(view.tree.root()) }
  }

  // ---- writing: the signer's lock is the one that acts, and it pays the fee ----
  /** A new collection. `max` caps it for ever. The same organizer and `salt` (the name, by default) give the same id. */
  create(signer, { name, max, about = {}, salt = name, royalty = 0, bound = false, revocable = false, recoverable = false, mutable = false, issue = [], ...rest } = {}) {
    // all of this is written for ever, so what looks like a mistake is refused here
    const odd = Object.keys(rest); if (odd.length) no('input', `unknown option: ${odd.join(', ')}`)
    if (typeof name !== 'string' || !name.trim()) no('input', 'a collection needs a name')
    if (name !== name.trim() || name.length > 80 || name.search(HIDDEN) >= 0) no('input', 'a name has up to 80 letters, none of them hidden, and no space at its ends')
    if (!Number.isInteger(max) || max < 1 || max > 0xffffffff) no('input', 'max is a whole number, from 1 to 4294967295')
    if (!Number.isInteger(royalty) || royalty < 0 || royalty > 5000) no('input', 'royalty is a whole number of hundredths of a percent, from 0 to 5000: 500 is 5%')
    if (royalty && bound) no('input', 'a bound badge is never sold, so it has no royalty')
    for (const [k, v] of Object.entries({ bound, revocable, recoverable, mutable })) if (typeof v !== 'boolean') no('input', `${k} is true or false`)
    if ('name' in about) no('input', 'the name goes in `name`, not in `about`')
    return this.#draft(signer, async (r, me) => {
      const made = act.create(me, S.H(te.encode('sorus/' + salt)), max, { ...S.TERMS, royalty, bound, revocable, recoverable, mutable }, te.encode(JSON.stringify({ name, ...about })))
      if (r.view.events.has(hex(made.event.id))) no('exists', 'you already have a collection with this name')
      const { items, files } = await this.#items(one(issue)); if (items.length > max) no('full', `only ${max} to issue`)
      return { acts: [made, ...(items.length ? [act.issue(made.event, items)] : [])], files, out: { collection: hex(made.event.id), numbers: items.map((_, i) => i + 1) } }
    })
  }
  /** Issues the next badges, up to 32 at a time. `to`: an owner or a list, one badge for each. In a list, { to, picture }
   *  or { to, content } gives a badge its own. `picture`: { type, data }, kept on chain. `once`: leaves out who already
   *  has a badge of the collection when it is sent, so it is safe to ask again. `issued` says who got which number. */
  issue(signer, id, to, { content, picture, once = false, ...rest } = {}) {
    only(rest, []); if (typeof once !== 'boolean') no('input', 'once is true or false')
    return this.#draft(signer, async (r, me) => {
      const e = this.#collection(r, id); if (!same(e.issuer, me) && !same(e.organizer, me)) no('not-allowed', 'only the organizer of this collection, or the issuer it named, can issue')
      if (!same(e.terms.dnaRoot, ZERO)) no('input', 'this collection fixed its contents in advance: use act() with raw.act.issue')
      let list = one(to); if (!list.length) no('input', 'nobody to issue to')
      if (once) {
        const has = new Set([...r.view.badges.values()].filter(b => same(b.id, e.id)).map(b => hex(b.owner))), left = []
        for (const x of list) { const o = await this.owner(x && typeof x === 'object' && 'to' in x ? x.to : x); if (!has.has(o)) { has.add(o); left.push(x) } }
        list = left; if (!list.length) no('exists', 'they already have a badge of this collection')
      }
      const { items, files } = await this.#items(list, { content, picture })
      if (e.issued + items.length > e.max) no('full', `only ${e.max - e.issued} left to issue`)
      return { acts: [act.issue(e, items)], files, out: { collection: hex(e.id), numbers: items.map((_, i) => e.issued + 1 + i), issued: items.map((x, i) => ({ owner: hex(x.to), number: e.issued + 1 + i })) } }
    })
  }
  give(signer, id, number, to) { return this.#draft(signer, async (r, me) => ({ acts: [act.transfer(this.#mine(r, id, number, me, true), bytes(await this.owner(to)))] })) }
  /** For sale at `price` CKB. `only`: the one owner who may buy it. The seller is paid at the signer's lock. */
  sell(signer, id, number, options = {}) {
    only(options, ['price', 'only']); const p = priceOf(options.price), { only: who } = options
    return this.#draft(signer, async (r, me) => ({ acts: [act.list(this.#mine(r, id, number, me, true), S.fixed(me, p, who ? { only: bytes(await this.owner(who)) } : {}))] }))
  }
  unlist(signer, id, number) { return this.#draft(signer, async (r, me) => ({ acts: [act.unlist(this.#mine(r, id, number, me))] })) }
  /** Burned is final: the number is never issued again. */
  burn(signer, id, number) { return this.#draft(signer, async (r, me) => ({ acts: [act.burn(this.#mine(r, id, number, me))] })) }
  /** Buys a badge listed in CKB, at its price now. `most`, in CKB, is the most it may cost, with what a small payment is topped up by. `to`: who gets it, when it is not the
   *  signer, as a passkey a server buys for. `locks`: lock scripts to pay, when the chain has shown only their hash. */
  buy(signer, id, number, { most, locks = [], to, ...rest } = {}) {
    only(rest, []); const top = most === undefined ? null : ckb(most, 'most')
    return this.#draft(signer, async (r, self) => {
      const me = to === undefined ? self : bytes(await this.owner(to)), b = this.#badge(r, id, number), s = b.sale, e = this.#collection(r, id); if (!s) no('not-for-sale', 'this badge is not for sale')
      if (!same(s.currency, ZERO)) no('input', 'this badge is sold for a token: use act() with raw.act.fill')
      if (!same(s.only, ZERO) && !same(s.only, me)) no('not-for-sale', 'this sale is for another buyer')
      const price = S.priceAt(s, r.header.t)
      const known = h => { const l = this.live.locks.get(hex(h)) ?? locks.map(x => ccc.Script.from(x)).find(x => x.hash() === hex(h)); if (!l) no('input', 'the lock to pay is not known: give it in `locks`'); return l }
      const pay = payments(price, b.rules.royalty, known(s.payTo), b.rules.royalty ? known(e.organizer) : null), cost = pay.reduce((n, p) => n + p.amount, 0n)
      if (top !== null && cost > top) no('price', `it costs ${ccc.fixedPointToString(cost)} CKB now`)
      return { acts: [act.fill(me, b, { event: e })], o: { pay, timed: s.start !== s.end }, out: { price: ccc.fixedPointToString(price), cost: ccc.fixedPointToString(cost) } }
    })
  }

  // ---- the powers an organizer kept when it made the collection ----
  /** Cancels badges of a `revocable` collection: a number, or up to 32. Final. */
  revoke(signer, id, numbers) { return this.#power(signer, id, numbers, 'revocable', (b, e) => act.revoke(b, e)) }
  /** Moves badges of a `recoverable` collection to another owner, for somebody who lost their key. */
  recover(signer, id, numbers, to) { return this.#power(signer, id, numbers, 'recoverable', async (b, e) => act.amend(b, bytes(await this.owner(to)), b.content, e)) }
  /** Gives badges of a `mutable` collection another content or picture, the same for all, or each its own with a list of
   *  { number, content }. It ends their sale, and any text signed before. */
  change(signer, id, numbers, { content, picture, ...rest } = {}) {
    only(rest, [])
    if (one(numbers).some(x => x && typeof x === 'object')) {
      if (content || picture) no('input', 'each badge has its content in the list, or all have the same')
      const own = new Map(one(numbers).map(x => [x?.number, bytes32(x?.content)])); return this.#power(signer, id, one(numbers).map(x => x?.number), 'mutable', (b, e) => act.amend(b, b.owner, own.get(b.number), e))
    }
    if (!content === !picture) no('input', 'a change has a content or a picture')
    const file = picture && pictureFile(picture), c = file ? S.fileContent(file) : bytes32(content)
    return this.#power(signer, id, numbers, 'mutable', (b, e) => act.amend(b, b.owner, c, e), file ? S.filePieces(file) : [])
  }
  /** Names who else may issue (`issuer`: an owner with a CKB lock, or null for nobody), or gives the collection, with every
   *  power, to the address `to`. An issuer named before stays, unless `issuer` says otherwise. The new organizer is shown by an output of about 61 CKB, which stays theirs. */
  handOver(signer, id, { to, issuer, ...rest } = {}) {
    only(rest, [])
    return this.#draft(signer, async (r, me) => {
      const e = this.#organized(r, id, me), lock = to ? await this.#lock(to) : (await signer.getRecommendedAddressObj()).script, next = to ? bytes(lock.hash()) : me
      const who = issuer === undefined ? e.issuer : issuer === null ? ZERO : bytes(await this.owner(issuer))
      if (same(next, e.organizer) && same(who, e.issuer)) no('input', 'this changes nothing: the organizer and the issuer are these already')
      return { acts: [act.handOver(e, next, who, 1)], o: { pay: [{ lock, amount: BigInt(8 + 33 + bytes(lock.args).length) * 100000000n }] } }
    })
  }

  /** Anything else in SPEC.md, in one transaction. `make(state, me)` gives { acts, pay, timed, files, out }: `acts` from raw.act;
   *  state.badge(id, number) and state.collection(id) are records as raw.act takes them, and `me` is the signer's owner. */
  act(signer, make) {
    return this.#draft(signer, async (r, me) => {
      const { acts, pay, timed, files = [], out } = await make({ badge: (id, n) => this.#badge(r, id, n), collection: id => this.#collection(r, id), time: r.header.t }, me)
      return { acts, files, out, o: { ...(pay && { pay }), ...(timed && { timed }) } }
    })
  }
  /** A new shard with the same scripts, for an app of its own. About 172 CKB stay in its cell for ever.
   *  Use it with new Sorus({ client, shard, deps: sorus.deps }). */
  async createShard(signer) {
    signs(signer); try {
      const cell = await this.#cell(), { args } = this.live.type, tx = ccc.Transaction.from({ outputs: [{ lock: cell.cellOutput.lock, type: this.live.type.clone() }], outputsData: [S.cellData(ZERO, 0)] })
      tx.addCellDeps(...await codeDeps(this.client, this.deps)); await tx.completeInputsByCapacity(signer)
      tx.outputs[0].type.args = ccc.hashTypeId(tx.inputs[0], 0) + args.slice(66); await tx.completeFeeBy(signer, RATE)
      const { type } = tx.outputs[0], hash = await signer.sendTransaction(tx); await this.client.waitTransaction(hash, 0, 300000)
      const s = new Sorus({ client: this.client, shard: type, deps: this.deps }); for (let n = 0; n < 60; n++) try { await s.root(); break } catch { await pause(500) } // a node says so before its index has it
      return { shard: { codeHash: type.codeHash, hashType: type.hashType, args: type.args }, hash }
    } catch (e) { throw explain(e, this.deps) }
  }

  // ---- owners with no CKB: they sign a text, and anyone sends it ----
  /** The text a passkey or a key signs. `kind`: 'give' (with `to`), 'sell' (with `price` in CKB, `payTo`, an address that is
   *  paid, and `only` for one buyer), 'unlist', 'burn' or 'swap' (with `for`, the { collection, number } it wants). It is good
   *  only once, and for `seconds`: 0 is for as long as the badge does not change. */
  async text(kind, id, number, options = {}) {
    const takes = { give: ['to'], sell: ['price', 'payTo', 'only'], unlist: [], burn: [], swap: ['for'] }[kind]; if (!takes) no('input', 'a text is to give, sell, unlist, burn or swap'); only(options, ['seconds', ...takes])
    const { seconds = 3600 } = options; if (!Number.isInteger(seconds) || seconds < 0) no('input', 'seconds is a whole number')
    const q = { kind, number }; if (kind === 'give') q.to = await this.owner(options.to)
    if (kind === 'sell') { priceOf(options.price); q.price = String(options.price); q.payTo = plain(ccc.Script.from(await this.#lock(options.payTo))); if (options.only !== undefined) q.only = await this.owner(options.only) }
    const r = await this.#read(), b = this.#badge(r, id, number); if (['give', 'sell', 'swap'].includes(kind) && b.rules.bound) no('bound', `badge ${number} does not change hands`)
    if (kind === 'swap') {
      const { collection = id, number: n } = options.for ?? {}, x = this.#badge(r, collection, n); if (x === b) no('input', 'a badge is swapped for another'); if (x.rules.bound) no('bound', `badge ${n} does not change hands`)
      if (this.live.locks.has(hex(b.owner))) no('input', `badge ${number} is at an address, and an address signs no text: its owner calls swap(), with a text for it signed by the other`)
      q.for = { collection: hex(x.id), number: n, changes: x.seq }
    }
    const until = seconds && Math.floor(Date.now() / 1000) + seconds, [word, lines] = signing(q, b)
    return { ...q, collection: hex(b.id), changes: b.seq, shard: this.shard, until, text: S.text(this.live.id, word, b, lines, until) }
  }
  /** Sends a signed text and pays its fee. `signed`: { publicKey, message, signature } from a passkey, or { publicKey, signature }
   *  from a CKB key. Or lists of both, in the same order, on up to 32 different badges, in one transaction. */
  carry(signer, request, signed) {
    const list = pairs(request, signed, 32, 'from 1 to 32 texts, each with who signed it: two lists of the same length'); this.#here(list)
    if (new Set(list.map(({ q }) => q.collection + ':' + q.number)).size !== list.length) no('input', 'one text for each badge at a time')
    if (list.some(({ q }) => q.kind === 'swap')) no('input', 'a swap is sent with swap()')
    return this.#draft(signer, async r => ({ o: this.#work(list), acts: list.map(p => { const { q } = p, { b, k } = this.#signed(r, p); if (q.payTo) this.live.locks.set(ccc.Script.from(q.payTo).hash(), ccc.Script.from(q.payTo)); return signing(q, b)[2](k.fields) }) })) // the lock is kept so that whoever buys here can pay it
  }
  /** Two people change badges, both or neither. One signed the text, text('swap', id, theirs, { for: { number } }), and `signer` gives the
   *  badge it asks for. Or both signed, each for the badge of the other: two lists, and `signer` only pays the fee. */
  swap(signer, request, signed) {
    const list = pairs(request, signed, 2, 'one text of a swap, or the two, each with who signed it'); this.#here(list)
    if (list.some(({ q }) => q.kind !== 'swap')) no('input', "a swap is made of texts of kind 'swap'"); if (list[1]) facing(list.map(p => p.q))
    return this.#draft(signer, async (r, me) => {
      const [x, y] = list.map(p => this.#signed(r, p)), w = list[0].q.for, other = y?.b ?? this.#badge(r, w.collection, w.number)
      if (x.b.rules.bound || other.rules.bound) no('bound', 'one of these badges does not change hands'); if (other.seq !== w.changes) no('not-live', `badge ${w.number} changed since the text was signed: ask for a new one`)
      if (!y && !same(other.owner, me)) no('not-owner', `this wallet does not own badge ${w.number}, the one that was asked for`)
      return { acts: [act.swap(x.b, other, x.k.fields, y?.k.fields)], o: this.#work(list) }
    })
  }
  /** A badge and who signed for it, when it is its owner and the badge is as it was. */
  #signed(r, p) {
    const { q } = p, b = this.#badge(r, q.collection, q.number), k = auth(p); if (!same(b.owner, k.owner)) no('not-owner', `this key does not own badge ${q.number}`)
    if (q.changes !== undefined && q.changes !== b.seq) no('not-live', `badge ${q.number} changed since the text was signed: ask for a new one`)
    return { b, k }
  }
  #here(list) { if (list.some(({ q }) => q.shard && q.shard !== this.shard)) no('input', 'this text is for another shard') }
  #work(list) { return { timed: list.some(({ q }) => q.until), cycles: list.reduce((n, { by }) => n + (by?.message ? CYCLES.passkey : CYCLES.key), CYCLES.base) } }

  #collection(r, id) { const e = r.view.events.get(hex(idOf(id))); if (!e) no('not-found', 'no such collection in this shard'); if (orNull(e.gone)) no('not-live', 'this collection moved to another shard'); return e }
  #organized(r, id, me) { const e = this.#collection(r, id); if (!same(e.organizer, me)) no('not-allowed', 'only the organizer of this collection can do this'); return e }
  #badge(r, id, number) { const b = r.view.badge(idOf(id), numberOf(number)); if (!b) no('not-found', `no badge ${number} in this collection`); if (stateOf(b) !== 'live') no('not-live', `badge ${number} is ${stateOf(b)}`); return b }
  #mine(r, id, number, me, moves) { const b = this.#badge(r, id, number); if (!same(b.owner, me)) no('not-owner', `this wallet does not own badge ${number}`); if (moves && b.rules.bound) no('bound', `badge ${number} does not change hands`); return b }
  #power(signer, id, numbers, rule, make, files = []) {
    const list = one(numbers); if (!list.length || list.length > 32 || new Set(list).size !== list.length) no('input', 'from 1 to 32 different numbers at a time')
    return this.#draft(signer, async (r, me) => {
      const e = this.#organized(r, id, me); if (!e.terms[rule]) no('not-allowed', `this collection was not made ${rule}`)
      return { acts: await Promise.all(list.map(n => make(this.#badge(r, id, n), e))), files, out: { collection: hex(e.id), numbers: list } }
    })
  }
  async #lock(x) {
    if (x && typeof x === 'object') return ccc.Script.from(x)
    try { return (await ccc.Address.fromString(x, this.client)).script } catch (e) { no('input', `not a CKB address of this network: ${x}`, { cause: e }) }
  }
  async #items(list, all = {}) {
    if (list.length > 32) no('input', '32 badges at a time, at most')
    const files = [], known = new Map(), items = [], contentOf = o => {
      if (!o.picture) return o.content === undefined ? ZERO : bytes32(o.content)
      if (o.content !== undefined) no('input', 'a badge has a content or a picture, not both')
      if (!known.has(o.picture)) { const f = pictureFile(o.picture); files.push(...S.filePieces(f, known.size)); known.set(o.picture, S.fileContent(f)) } // given to several people, it is written once
      return known.get(o.picture)
    }
    for (const [i, x] of list.entries()) {
      const own = x && typeof x === 'object' && 'to' in x
      try { items.push({ to: bytes(await this.owner(own ? x.to : x)), content: contentOf(own && (x.picture || x.content !== undefined) ? x : all) }) } catch (e) { if (list.length > 1 && e instanceof SorusError) e.message += ` (number ${i + 1} of the list)`; throw e }
    }
    return { items, files }
  }
  #draft(signer, make) { signs(signer); return new Draft(this, signer, make) }
  /** One at a time: two transactions of one object would take the same cells. */
  inTurn(f) { const p = this.turns.then(f); this.turns = p.catch(() => {}); return p }
}

/** What a method returns: the plan of one transaction. */
class Draft {
  constructor(sorus, signer, make) { Object.assign(this, { sorus, signer, make }) }
  /** Builds the transaction, unsigned: { tx, fee, toll, ...what the action gives }. */
  async build() { try { return await this.#build() } catch (e) { throw explain(e, this.sorus.deps) } }
  async #build() {
    const { client, live } = this.sorus, r = await live.load(), lock = (await this.signer.getRecommendedAddressObj()).script, me = bytes(lock.hash())
    const { acts, o, files = [], out } = await this.make(r, me), plan = await live.prepare(r, acts, o), tx = toTx(plan), fixed = tx.outputs.length
    // who acts is the lock of the first input after the shard's, so one of this wallet's cells goes there
    let cell; for await (const c of client.findCellsOnChain({ script: lock, scriptType: 'lock', scriptSearchMode: 'exact', filter: PLAIN, withData: true }, 'desc', 10)) { cell ??= c; if (!await client.cache.isUnusable(c.outPoint)) { cell = c; break } } // not one that is being spent, or that a gatherer keeps
    if (!cell) no('funds', 'this wallet needs a cell with CKB to act and pay the fee'); tx.addInput(cell)
    const work = (o?.cycles ?? 0) * WEIGHT, size = tx.toBytes().length + 200 // signatures take more work than bytes, and the fee is for the larger
    await tx.completeFeeBy(this.signer, work > size ? RATE * BigInt(Math.ceil(work)) / BigInt(size) : RATE)
    if (files.length) { // the pictures go after the witnesses of the inputs, and the change pays for them
      const before = tx.toBytes().length; while (tx.witnesses.length < tx.inputs.length) tx.witnesses.push('0x'); for (const f of files) tx.witnesses.push(hex(f))
      const all = tx.toBytes().length; if (all > ROOM) no('input', `with the pictures it takes ${all} bytes, and there is room for ${ROOM}`)
      const change = tx.outputs.length > fixed ? tx.outputs.at(-1) : null, cost = BigInt(all - before)
      if (!change || change.capacity - cost < BigInt(change.occupiedSize) * 100000000n) no('funds', 'not enough CKB left to pay for the picture')
      change.capacity -= cost
    }
    return { ...out, tx, fee: await tx.getFee(client), toll: BigInt(plan.toll) }
  }
  /** Signs it and has a node run both scripts, and sends nothing. */
  async check() { try { const b = await this.#build(), signed = await this.signer.signTransaction(b.tx).catch(e => { throw unsigned(e) }); return { ...b, tx: signed, cycles: await this.sorus.client.estimateCycles(signed) } } catch (e) { throw explain(e, this.sorus.deps) } }
  /** Signs and sends it, and waits for its block. People who use one shard take turns: this waits for its own, up to
   *  `timeout` seconds, and builds again only when the one it sent can no longer enter a block. `onSent(hash)` is called when
   *  a node took it, before the block. `maxToll`, in CKB, is the most it pays when the shard is crowded. */
  send(options = {}) { only(options, ['timeout', 'maxToll', 'onSent']); return this.sorus.inTurn(() => this.#send(options)) }
  async #send({ timeout = 300, maxToll = 1, onSent } = {}) {
    const { client, deps, live } = this.sorus, end = Date.now() + timeout * 1000, most = ckb(maxToll, 'maxToll')
    const free = (o, pool) => client.getCellLiveNoCache(o, false, pool), known = async h => ['sent', 'pending', 'proposed', 'committed'].includes((await client.getTransactionNoCache(h).catch(() => null))?.status)
    for (let why; ; await pause(1000 + Math.random() * 1500)) {
      if (Date.now() > end) no('busy', `the shard was busy for ${timeout} seconds, and nothing was sent`, { cause: why })
      let b, hash
      try {
        const now = await live.load(); if (!await free({ txHash: now.tip, index: now.index }, true)) continue // somebody's is on its way
        b = await this.#build()
      } catch (e) { if (!LOST.test(e.message)) throw explain(e, deps); why = e; continue }
      if (b.toll > most) no('toll', `the shard is crowded and asks a toll of ${ccc.fixedPointToString(b.toll)} CKB now, above maxToll`, { toll: b.toll })
      const mine = b.tx.hash(), at = b.tx.inputs[0].previousOutput
      try { hash = await this.signer.sendTransaction(b.tx) } catch (e) {
        // a node may have taken it, and its answer was lost on the way. A refusal by the scripts is an answer, and its text links to nervosnetwork
        const lost = NET.test(e.message) && !LOST.test(e.message) && explain(e, deps).code === 'node'
        for (let n = 0; !hash && n < (lost ? 8 : 1); n++) { if (n) await pause(2000); if (await known(mine)) hash = mine }
        if (!hash && lost) no('pending', 'the connection fell while it was being sent, and nobody can say yet whether it went: look at `hash` before trying again', { hash: mine, cause: e })
        if (!hash) { const x = explain(e, deps); if (!LOST.test(e.message) || x.code === 'outdated') throw unsigned(e, x); why = e; continue }
      }
      onSent?.(hash)
      if (await this.#entered(hash, at, end)) return { ...b, hash }
      why = new Error('somebody else went first'); await client.cache?.clear() // it holds the change of one that never was
    }
  }
  /** Whether `hash` entered a block. False only when the shard's cell `at` was spent by another. */
  async #entered(hash, at, end) {
    const { client, live } = this.sorus
    for (let gone = 0; ; await pause(1500)) {
      try {
        const t = await client.getTransactionNoCache(hash)
        if (t?.status === 'committed') { while (Date.now() < end) { try { if ((await live.load()).tip !== at.txHash) break } catch { /* again */ } await pause(500) } return true } // a node says so before its index has it
        const waiting = t && t.status !== 'rejected' && t.status !== 'unknown'
        gone = waiting || await client.getCellLiveNoCache(at, false, false) ? 0 : gone + 1; if (gone > 2) return false
      } catch { /* the node did not answer: ask again */ }
      if (Date.now() > end) no('pending', 'it was sent and is not in a block yet: look at `hash` before trying again', { hash })
    }
  }
}

/** The owner whose key signed `text`, a text of yours, or null. It says who is in front of you: put in the text what it is
 *  for and a number used once, as `Door of Concert, 8f3a...`, or an old answer serves again. `signed` is what carry() takes.
 *  With a passkey, give `host`, the domain of your page, so that what was signed on another page is refused. */
export function whoSigned(text, signed, { host } = {}) {
  if (typeof text !== 'string' || !text) no('input', 'the text that was signed')
  try {
    const pub = bytes(signed.publicKey), hash = bytes(ccc.hashCkb(pub)).slice(0, 20)
    if (!signed.message) {
      const sig = bytes(signed.signature); if (pub.length !== 33 || sig.length !== 65) return null
      return secp256k1.verify(sig.slice(0, 64), bytes(ccc.hashCkb(te.encode('Nervos Message:' + text))), pub, { prehash: false }) ? hex(S.keyOwner(hash, 0)) : null
    }
    const m = bytes(signed.message), ad = m.slice(0, 37), cd = m.slice(37); let sig = bytes(signed.signature); if (pub.length !== 64 || !(ad[32] & 1)) return null
    const said = JSON.parse(new TextDecoder().decode(cd)), want = btoa(String.fromCharCode(...te.encode(text))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
    if (said.type !== 'webauthn.get' || said.challenge !== want || (host !== undefined && !same(ad.slice(0, 32), sha256(te.encode(host))))) return null
    if (sig.length !== 64) sig = p256.Signature.fromBytes(sig, 'der').toBytes('compact')
    return p256.verify(sig, sha256(ccc.bytesConcat(ad, sha256(cd))), Uint8Array.from([4, ...pub]), { prehash: false, lowS: false }) ? hex(S.keyOwner(hash, 1)) : null
  } catch { return null }
}

/** The badges of an owner (its 32 bytes, from sorus.owner) from readers nobody has to trust: each answer is checked
 *  against the root `live()` reads, as () => sorus.root(). See docs/READER.md. */
export async function ask(urls, owner, live, get) {
  if (!/^0x[0-9a-f]{64}$/.test(owner)) no('input', 'an owner here is 32 bytes: sorus.owner(address) gives them')
  try { const a = await askReaders(urls, owner, live, get); return { root: a.root, badges: a.stickers.map(b => tell(rich(b))), collections: a.collections.map(e => show(rich(e))), readers: a.readers } } catch (e) { throw e.readers ? new SorusError('node', 'no reader could be used', { readers: e.readers, cause: e }) : explain(e) }
}

/** Checks a proof() against `root`, read from a node you trust (`await sorus.root()`). Gives what is proven,
 *  { badge, collection }, or null when it does not hold. Look at badge.state: only 'live' is good. */
export function verify(p, root) {
  if (!root) no('input', "a proof is checked against the root in the shard's live cell: give it, from sorus.root()")
  try {
    check({ stickers: [p.badge], collections: [p.collection], proof: p.proof }, root)
    const b = rich(p.badge), e = rich(p.collection); if (!same(b.id, e.id)) return null
    const { collection, number, state, ...more } = tell(b), ended = state === 'burned' || state === 'revoked' // such a badge leaves only that on the chain, and not who had it
    return { badge: ended ? { collection, number, state } : { collection, number, state, ...more }, collection: show(e) }
  } catch { return null }
}

const signs = s => { if (typeof s?.sendTransaction !== 'function' || typeof s.getRecommendedAddressObj !== 'function') no('input', 'the first argument is a signer of CCC, as new ccc.SignerCkbPrivateKey(client, key)') }
function pictureFile({ type, data } = {}) { if (!PICTURES.includes(type)) no('input', `a picture is one of ${PICTURES.join(', ')}`); let d; try { d = data?.arrayBuffer ? null : bytes(data ?? []) } catch { d = null }; if (!d) no('input', 'the data of a picture is its bytes, a Uint8Array or an ArrayBuffer: a Blob gives them with `await blob.arrayBuffer()`'); if (!d.length) no('input', 'the picture is empty'); return S.fileOf(type, d) }
const stateOf = b => b.state ?? (b.burned ? 'burned' : b.revoked ? 'revoked' : orNull(b.gone) ? 'exported' : 'live')
const orNull = x => (!x || same(x, ZERO) ? null : hex(x))
/** A record as plain JSON, and back. */
function plain(x) { return typeof x === 'bigint' ? x.toString() : x instanceof Uint8Array ? hex(x) : x && typeof x === 'object' ? Object.fromEntries(Object.entries(x).filter(([, v]) => v !== undefined).map(([k, v]) => [k, plain(v)])) : x }
function rich(x) {
  const back = (o, hashes, amounts = []) => ({ ...o, ...Object.fromEntries(hashes.filter(k => o[k] != null).map(k => [k, bytes(o[k])])), ...Object.fromEntries(amounts.map(k => [k, BigInt(o[k])])) })
  const o = back(x, ['id', 'owner', 'content', 'gone', 'organizer', 'issuer', 'from', 'meta', 'data'])
  if (o.sale) o.sale = back(o.sale, ['payTo', 'only', 'currency'], ['start', 'end']); if (o.terms) o.terms = back(o.terms, ['currency', 'dnaRoot'], ['price'])
  return o
}
/** A name as an app can show it. Anyone can write one straight to the chain, so what hides in it is taken out. */
const clean = s => (typeof s === 'string' ? s.replace(HIDDEN, '').trim().slice(0, 80) : '')
function show(e) {
  let about = {}; try { about = JSON.parse(new TextDecoder().decode(e.data ?? new Uint8Array())) } catch { /* a collection may say nothing readable */ }
  const { currency, dnaRoot, ...rules } = e.terms
  return { id: hex(e.id), name: clean(about?.name), about, organizer: hex(e.organizer), issuer: orNull(e.issuer), max: e.max, issued: e.issued, rules, movedTo: orNull(e.gone) }
}
function tell(b) {
  const state = stateOf(b), s = b.sale
  return { collection: hex(b.id), number: b.number, owner: hex(b.owner), content: hex(b.content), changes: b.seq, rules: b.rules, state, movedTo: orNull(b.gone), sale: state === 'live' && s ? { price: ccc.fixedPointToString(s.start), falls: s.start !== s.end, currency: same(s.currency, ZERO) ? 'CKB' : hex(s.currency), only: orNull(s.only) } : null }
}
