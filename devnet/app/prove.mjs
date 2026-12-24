// Checks one badge against the shard's root, in a browser or in node, with nothing but blake2b.
// Written from the tree's rules (sparse-merkle-tree 0.6.2), apart from the server's tool.
import { blake2b } from '@noble/hashes/blake2.js'

const te = new TextEncoder()
export const unhex = h => Uint8Array.from(h.replace(/^0x/, '').match(/../g) ?? [], x => parseInt(x, 16))
export const hex = b => '0x' + [...b].map(x => x.toString(16).padStart(2, '0')).join('')
const u32 = n => new Uint8Array([n, n >>> 8, n >>> 16, n >>> 24])
/** blake2b-256 of the parts, as CKB does it. */
export function H(...parts) {
  const h = blake2b.create({ dkLen: 32, personalization: te.encode('ckb-default-hash') })
  for (const p of parts) h.update(p instanceof Uint8Array ? p : Uint8Array.from(p))
  return h.digest()
}
export const badgeKey = (id, n) => H([2], id, u32(n))
/** `rules`: whether it stays with its owner (bound), what its organizer may do to it (revocable,
 *  recoverable, mutable), and the organizer's part of a sale (royalty). `listing`: the hash of its sale, or nothing. */
export const badgeValue = (owner, content, seq, rules, listing = new Uint8Array(32)) => H(owner, content, u32(seq), [(rules.bound ? 2 : 0) | (rules.revocable ? 4 : 0) | (rules.recoverable ? 8 : 0) | (rules.mutable ? 16 : 0), rules.royalty & 255, rules.royalty >> 8], listing)
/** The value of the badge as the server tells it. */
export const valueOf = (B, content = unhex(B.content ?? '0x')) => (B.burned ? BURNED : B.revoked ? REVOKED : badgeValue(unhex(B.owner), content, B.seq, B.rules, unhex(B.sale)))
export const BURNED = new Uint8Array(32).fill(0xff), REVOKED = new Uint8Array(32).fill(0xfe)

export const bit = (k, i) => (k[i >> 3] >> (i & 7)) & 1
export const parent = (k, h) => { const o = new Uint8Array(32); if (h < 255) for (let i = h + 1; i < 256; i++) if (bit(k, i)) o[i >> 3] |= 1 << (i & 7); return o }
const isZero = v => !v.zeros && v.h.every(x => !x)
export const hashOf = v => (v.zeros ? H([2], v.base, v.bits, [v.zeros & 255]) : v.h)
function withZero(h, key, v, right) {
  const bits = v.zeros ? v.bits.slice() : new Uint8Array(32)
  if (right) bits[h >> 3] |= 1 << (h & 7)
  return { base: v.zeros ? v.base : H([h], key, v.h), bits, zeros: (v.zeros ?? 0) + 1 }
}
export function merge(h, key, l, r) {
  if (isZero(l)) return isZero(r) ? l : withZero(h, key, r, true)
  if (isZero(r)) return withZero(h, key, l, false)
  return { h: H([1], [h], key, hashOf(l), hashOf(r)) }
}

/** Climbs from one leaf to the root. Returns { root, steps }: a step for each real neighbour. */
export function climb(key, value, proof) {
  let p = 0, height = 0, cur = null, at = key
  const steps = [], take = n => { if (p + n > proof.length) throw new Error('proof cut short'); p += n; return proof.slice(p - n, p) }
  const join = other => {
    if (!cur || height > 255) throw new Error('bad proof')
    const right = bit(at, height), up = parent(at, height)
    const next = right ? merge(height, up, other, cur) : merge(height, up, cur, other)
    if (!isZero(other)) steps.push({ height, right: !!right, mine: hex(hashOf(cur)), other: hex(hashOf(other)), up: hex(hashOf(next)) })
    cur = next; at = up; height++
  }
  while (p < proof.length) {
    const op = take(1)[0]
    if (op === 0x4c) { if (cur) throw new Error('one leaf expected'); cur = { h: value } }
    else if (op === 0x50) join({ h: take(32) })
    else if (op === 0x51) { const zeros = take(1)[0], base = take(32), bits = take(32); if (!zeros || zeros > height || bits.some((b, i) => b && [0, 1, 2, 3, 4, 5, 6, 7].some(j => b >> j & 1 && (i * 8 + j >= height || i * 8 + j < height - zeros)))) throw new Error('bad proof'); join({ zeros, base, bits }) }
    else if (op === 0x4f) { const n = take(1)[0] || 256; for (let i = 0; i < n; i++) join({ h: new Uint8Array(32) }) }
    else throw new Error('unknown step in proof')
  }
  if (!cur || height !== 256) throw new Error('the proof does not reach the root')
  return { root: hex(hashOf(cur)), steps }
}

/** The tree as it forks: { bit, l, r } inside, { i } for a leaf (index in `keys`). */
export function forks(keys) {
  const cmp = (a, b) => { for (let i = 31; i >= 0; i--) if (a[i] !== b[i]) return a[i] - b[i]; return 0 }
  const s = keys.map((k, i) => ({ k, i })).sort((a, b) => cmp(a.k, b.k))
  const top = (a, b) => { for (let i = 31; i >= 0; i--) if (a[i] !== b[i]) return i * 8 + 31 - Math.clz32(a[i] ^ b[i]); return -1 }
  const build = (lo, hi) => {
    if (hi - lo === 1) return { i: s[lo].i }
    const b = top(s[lo].k, s[hi - 1].k); let a = lo, z = hi
    while (a < z) { const m = (a + z) >> 1; if (bit(s[m].k, b)) z = m; else a = m + 1 }
    return { bit: b, l: build(lo, a), r: build(a, hi) }
  }
  return s.length ? build(0, s.length) : null
}
