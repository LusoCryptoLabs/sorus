// The shard (SPEC.md, version 3) in JavaScript: values, texts and actions.
import { ccc } from '@ckb-ccc/core'
import { Tree } from './smt.mjs'

export const VERSION = 3
export const hex = b => ccc.hexFrom(b)
export const bytes = x => ccc.bytesFrom(x)
export const H = (...parts) => bytes(ccc.hashCkb(ccc.bytesConcat(...parts.map(bytes))))
export const u8 = n => new Uint8Array([n])
export const u16 = n => { const b = new Uint8Array(2); new DataView(b.buffer).setUint16(0, n, true); return b }
export const u32 = n => { const b = new Uint8Array(4); new DataView(b.buffer).setUint32(0, n, true); return b }
export const u64 = n => { const b = new Uint8Array(8); new DataView(b.buffer).setBigUint64(0, BigInt(n), true); return b }
export const ZERO = new Uint8Array(32)
export const BURNED = new Uint8Array(32).fill(0xff)

export const REVOKED = new Uint8Array(32).fill(0xfe)
export const eventKey = id => H([1], id), badgeKey = (id, n) => H([2], id, u32(n))
/** Key owners. alg 0: CKB secp256k1, key hash = blake160(compressed key). alg 1: passkey, blake160(x | y). */
export const keyOwner = (pkh, alg = 0) => H(new TextEncoder().encode('k'), [alg], pkh)
/** A shard cell's data. */
export const cellData = (root, heat) => hex(ccc.bytesConcat(u8(VERSION), root, u8(heat)))
const cat = ccc.bytesConcat, te = new TextEncoder(), B = s => te.encode(s)
export const u128 = n => cat(u64(BigInt(n) & 0xffffffffffffffffn), u64(BigInt(n) >> 64n))
export const same = (a, b) => hex(a) === hex(b), zero = x => same(x, ZERO)

/** terms: { open, royalty (of 10000), price, currency, dnaRoot, and the flags each badge keeps } */
export const FLAGS = { bound: 2, revocable: 4, recoverable: 8, mutable: 16 }
const none = Object.fromEntries(Object.keys(FLAGS).map(k => [k, false]))
export const TERMS = { open: false, ...none, royalty: 0, price: 0n, currency: ZERO, dnaRoot: ZERO }
const flagsOf = r => Object.entries(FLAGS).reduce((n, [k, f]) => n | (r[k] ? f : 0), 0)
export const readFlags = n => Object.fromEntries(Object.entries(FLAGS).map(([k, f]) => [k, !!(n & f)]))
export const termsBytes = t => cat(u8((t.open ? 1 : 0) | flagsOf(t)), u16(t.royalty), u128(t.price), t.currency, t.dnaRoot)
export const rulesOf = t => ({ ...readFlags(flagsOf(t)), royalty: t.royalty }), rulesBytes = r => cat(u8(flagsOf(r)), u16(r.royalty))
// event: { id, organizer, issuer, from, max, issued, meta, terms, gone }
const fields = e => cat(e.organizer, e.issuer ?? ZERO, e.from, u32(e.max), u32(e.issued), e.meta, termsBytes(e.terms))
export const eventValue = e => H(fields(e)), exportedEvent = (dest, e) => H(B('X'), dest, fields(e))
const readEvent = e => cat(fields(e), e.gone ?? ZERO), entry = e => (e.gone && !zero(e.gone) ? exportedEvent(e.gone, e) : eventValue(e))
export const eventId = (organizer, salt) => H(B('e'), organizer, salt), importedId = (from, old) => H(B('i'), from, old)
// badge: { id, number, content, seq, owner, rules, sale }; `sale` when it is listed
export const listing = b => (b.sale ? H(saleBytes(b.sale)) : ZERO)
export const badgeValue = b => H(b.owner, b.content, u32(b.seq), rulesBytes(b.rules), listing(b)), exportedBadge = (dest, b) => H(B('x'), dest, b.owner, b.content, rulesBytes(b.rules))
const head = b => cat(b.id, u32(b.number), b.content, u32(b.seq), rulesBytes(b.rules)), key = b => badgeKey(b.id, b.number)
/** The next `seq` under `owner`: for sale when `sale` is given, else not. */
export const moved = (b, owner, sale) => ({ ...b, owner, seq: b.seq + 1, sale })
// sale: { payTo, only, currency, start, end, t0, t1 }; fixed() makes the plain one
export const fixed = (payTo, price, more = {}) => ({ payTo, only: ZERO, currency: ZERO, start: BigInt(price), end: BigInt(price), t0: 0, t1: 0, ...more })
export const saleBytes = s => cat(s.payTo, s.only, s.currency, u128(s.start), u128(s.end), u64(s.t0), u64(s.t1))
export function priceAt(s, t) { if (s.end === s.start || t <= s.t0) return s.start; if (t >= s.t1) return s.end; return s.start - ((s.start - s.end) * BigInt(t - s.t0)) / BigInt(s.t1 - s.t0) }

// ---- the signed text ----
const hx = b => { const h = hex(b).slice(2); return h.slice(0, 32) + ' ' + h.slice(32) }
export const text = (shard, action, b, lines, until = 0) => ['CKB badge shard', `action: ${action}`, `number: ${b.number}`, `seq: ${b.seq}`, ...lines.map(([k, v]) => `${k}: ${v}`), `send before: ${until || 'no limit'}`, `event: ${hx(b.id)}`, `shard: ${hx(shard)}`].join('\n')
export const lines = {
  transfer: to => [['to', hx(to)]], export: dest => [['to', hx(dest)]], burn: () => [], unlist: () => [],
  list: (b, s) => [['price', s.start], ...(s.end < s.start ? [['falls to', s.end], ['from time', s.t0], ['to time', s.t1]] : []), ['currency', zero(s.currency) ? 'shannon (100000000 is 1 CKB)' : hx(s.currency)], ['pay to', hx(s.payTo)], ...(zero(s.only) ? [] : [['only to', hx(s.only)]]), ...(b.rules.royalty ? [['royalty', `${b.rules.royalty} of 10000`]] : [])],
  swap: other => [['for number', other.number], ['for seq', other.seq], ['for event', hx(other.id)]],
}
/** auth fields: ACTOR, or what a key returns for the text: { alg, until, rest } with `rest` from key hash on. */
export const ACTOR = u8(0xff), signed = (alg, until, rest) => cat(u8(alg), u64(until), rest)

// ---- actions: fields and the changes they make ----
export const act = {
  create: (me, salt, max, terms, data, issuer = ZERO) => { const e = { id: eventId(me, salt), organizer: me, issuer, from: ZERO, max, issued: 0, meta: H(data), terms }; return { event: e, fields: cat(u8(1), salt, issuer, u32(max), termsBytes(terms), u32(data.length), data), changes: [[eventKey(e.id), eventValue(e)]] } },
  issue: (e, items) => ({
    fields: cat(u8(2), e.id, fields(e), u16(items.length), ...items.map(i => cat(i.to, i.content, u8(i.path?.length ?? 0), ...(i.path ?? [])))),
    changes: [[eventKey(e.id), eventValue({ ...e, issued: e.issued + items.length })], ...items.map((i, k) => { const b = { id: e.id, number: e.issued + 1 + k, content: i.content, seq: 0, owner: i.to, rules: rulesOf(e.terms) }; return [key(b), badgeValue(b)] })],
  }),
  transfer: (b, to, auth = ACTOR) => ({ fields: cat(u8(3), head(b), listing(b), to, auth), changes: [[key(b), badgeValue(moved(b, to))]] }),
  list: (b, s, auth = ACTOR) => ({ fields: cat(u8(4), head(b), listing(b), saleBytes(s), auth), changes: [[key(b), badgeValue(moved(b, b.owner, s))]] }),
  unlist: (b, auth = ACTOR) => ({ fields: cat(u8(5), head(b), listing(b), auth), changes: [[key(b), badgeValue(moved(b, b.owner))]] }),
  /** `to` receives the badge; whoever sends pays. `event` and `royaltyIndex` when the badge pays a royalty. */
  fill: (to, b, { header = 0, pay = 1, event, royaltyIndex = 2 } = {}) => ({ fields: cat(u8(6), head(b), b.owner, saleBytes(b.sale), to, u32(header), u32(pay), ...(b.rules.royalty ? [readEvent(event), u32(royaltyIndex)] : [])), changes: [[key(b), badgeValue(moved(b, to))], ...(b.rules.royalty ? [[eventKey(b.id), entry(event)]] : [])] }),
  burn: (b, auth = ACTOR) => ({ fields: cat(u8(7), head(b), listing(b), auth), changes: [[key(b), BURNED]] }),
  mint: (to, e, content, path, pay) => { const b = { id: e.id, number: e.issued + 1, content, seq: 0, owner: to, rules: rulesOf(e.terms) }; return { fields: cat(u8(8), e.id, fields(e), to, content, u8(path.length), ...path, u32(pay)), changes: [[eventKey(e.id), eventValue({ ...e, issued: e.issued + 1 })], [key(b), badgeValue(b)]] } },
  swap: (a, b, authA = ACTOR, authB = ACTOR) => ({ fields: cat(u8(9), head(a), listing(a), head(b), listing(b), authA, authB), changes: [[key(a), badgeValue(moved(a, b.owner))], [key(b), badgeValue(moved(b, a.owner))]] }),
  export: (b, dest, auth = ACTOR) => ({ fields: cat(u8(10), head(b), listing(b), dest, auth), changes: [[key(b), exportedBadge(dest, b)]] }),
  exportEvent: (e, dest) => ({ fields: cat(u8(11), e.id, fields(e), dest), changes: [[eventKey(e.id), exportedEvent(dest, e)]] }),
  importEvent: (old, source, dep, proof) => { const e = { ...old, id: importedId(source, old.id), from: source }; return { event: e, fields: cat(u8(12), old.id, source, u32(dep), fields(old), u32(proof.length), proof), changes: [[eventKey(e.id), eventValue(e)]] } },
  importBadge: (e, old, path, dep, proof) => { const b = { ...old, id: e.id, seq: 0 }; return { badge: b, fields: cat(u8(13), old.id, readEvent(e), u32(old.number), old.owner, old.content, u8(path.length), ...path, u32(dep), u32(proof.length), proof), changes: [[eventKey(e.id), entry(e)], [key(b), badgeValue(b)]] } },
  /** `index` is the output that shows the new organizer's cell. */
  handOver: (e, organizer, issuer = ZERO, index = 1) => { const n = { ...e, organizer, issuer }; return { event: n, fields: cat(u8(14), e.id, readEvent(e), organizer, issuer, u32(index)), changes: [[eventKey(e.id), entry(n)]] } },
  revoke: (b, e) => ({ fields: cat(u8(15), head(b), b.owner, listing(b), readEvent(e)), changes: [[key(b), REVOKED], [eventKey(b.id), entry(e)]] }),
  amend: (b, to, content, e) => { const n = { ...moved(b, to), content }; return { badge: n, fields: cat(u8(16), head(b), b.owner, listing(b), to, content, readEvent(e)), changes: [[key(b), badgeValue(n)], [eventKey(b.id), entry(e)]] } },
}
/** The tree as the builders use it. `step` proves the keys of `changes` on it, then applies them. */
export class State { constructor(tree = new Tree()) { this.tree = tree } get(k) { return hex(this.tree.get(bytes(k))) } copy() { return new State(this.tree) } }
export function step(state, changes) { const proof = state.tree.proof(changes.map(c => c[0])); for (const [k, v] of changes) state.tree = state.tree.set(k, v); return { proof, root: state.tree.root() } }
export const batch = acts => ({ fields: cat(u16(acts.length), ...acts.map(a => a.fields)), changes: acts.flatMap(a => a.changes) })
/** Heat and toll of an update that proves `rest` blocks. */
export function heatAfter(heat, rest) { const h = Math.min(255, Math.max(0, heat - 2 * Math.min(rest, 255)) + 1); return { heat: h, toll: h <= 16 ? 0n : 100000n << BigInt(h - 16) } }


// Commitment of contents: leaf N-1 is H(0 | N | content), node H(1 | left | right), padded
// with zero nodes to the smallest power of two that holds `max`. One content per number.
export function commitment(contents, max = contents.length) {
  let level = contents.map((c, i) => H([0], u32(i + 1), c))
  let size = 1; while (size < max) size *= 2
  while (level.length < size) level.push(ZERO)
  const pos = contents.map((_, i) => i), proofs = contents.map(() => [])
  while (level.length > 1) {
    pos.forEach((p, k) => { proofs[k].push(level[p ^ 1]); pos[k] = p >> 1 })
    const next = []
    for (let i = 0; i < level.length; i += 2) next.push(H([1], level[i], level[i + 1]))
    level = next
  }
  return { root: level[0], proofs }
}

// ---- a picture, for a badge whose content is its hash ----
// file = type length u8 | type | bytes, and the badge's content is H("badge file" | file).
// The transaction that issues the badge carries the file in witnesses placed after those of its
// inputs, in pieces: the usual CKB lock refuses a witness over 32 KB (code -22).
//   piece = "badge file" | file number u16 | piece number u16 | pieces u16 | part of the file
// The scripts do not read them. A reader joins the pieces and keeps the file whose hash is the
// content, so nobody can put another picture in its place.
export const FILE = B('badge file'), PIECE = 32000
export const fileOf = (mime, data) => cat(u8(mime.length), B(mime), data), fileContent = file => H(FILE, file)
export function filePieces(file, number = 0) { const n = Math.ceil(file.length / PIECE); return Array.from({ length: n }, (_, i) => cat(FILE, u16(number), u16(i), u16(n), file.slice(i * PIECE, (i + 1) * PIECE))) }
export function readFile(witnesses, content) {
  const files = new Map()
  for (const w of witnesses) { const b = bytes(w), n16 = o => b[o] | b[o + 1] << 8; if (b.length < 16 || FILE.some((x, i) => b[i] !== x)) continue; const [f, i, n] = [10, 12, 14].map(n16); const t = files.get(f) ?? files.set(f, { n, parts: [] }).get(f); if (n === t.n && i < n) t.parts[i] ??= b.slice(16) }
  for (const t of files.values()) { if (t.parts.filter(Boolean).length !== t.n) continue; const file = cat(...t.parts); if (!same(fileContent(file), content)) continue; const n = file[0]; return { mime: new TextDecoder().decode(file.slice(1, 1 + n)), data: file.slice(1 + n), file } }
  return null
}
