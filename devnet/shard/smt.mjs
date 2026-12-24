// The sparse Merkle tree of the shard in JavaScript, immutable: `set` returns a new tree that shares
// what did not change, so a pending state costs little. Gives the same roots as the Rust library and
// proofs in its compiled form. A key with the value zero is absent.
import { H, bit } from '../app/prove.mjs'

const ZERO = new Uint8Array(32), eq = (a, b) => { for (let i = 0; i < 32; i++) if (a[i] !== b[i]) return false; return true }
/** The highest bit where two keys differ, or -1. */
export const fork = (a, b) => { for (let i = 31; i >= 0; i--) if (a[i] !== b[i]) return i * 8 + 31 - Math.clz32(a[i] ^ b[i]); return -1 }
const order = (a, b) => { for (let i = 31; i >= 0; i--) if (a[i] !== b[i]) return a[i] - b[i]; return 0 }
/** The part of a key above a height. */
const above = (k, h) => { const o = new Uint8Array(32); for (let i = h + 1; i < 256; i = (i | 7) + 1) { const b = i >> 3; o[b] = k[b] & (0xff << (i & 7)) } return o }
const hash = v => (v.zeros ? H([2], v.base, v.bits, [v.zeros & 255]) : v.h)
/** A subtree's value at height `from`, carried up to `to` with nothing beside it. */
function lift(v, key, from, to) {
  if (from === to) return v
  const bits = v.zeros ? v.bits.slice() : new Uint8Array(32); for (let i = from; i < to; i++) if (bit(key, i)) bits[i >> 3] |= 1 << (i & 7)
  return { base: v.zeros ? v.base : H([from], above(key, from), v.h), bits, zeros: (v.zeros ?? 0) + to - from }
}
// node: { key, v } for a leaf, { key, at, l, r, v } for a fork at bit `at`; v is its value at `top`
const top = n => (n.at === undefined ? 0 : n.at + 1), leaf = (key, value) => ({ key, v: { h: value } })
// A fork's value is worked out when it is asked for, once: many changes in a row cost one hash per node.
class Fork {
  constructor(at, l, r) { this.key = l.key; this.at = at; this.l = l; this.r = r; this.h = null }
  get v() { const { at, l, r } = this; this.h ??= H([1], [at], above(l.key, at), hash(lift(l.v, l.key, top(l), at)), hash(lift(r.v, r.key, top(r), at))); return { h: this.h } }
}
const join = (at, l, r) => new Fork(at, l, r)
function put(n, key, value) {
  if (!n) return value ? leaf(key, value) : null
  const f = fork(n.key, key)
  if (f < 0 ? n.at === undefined : false) return value ? leaf(key, value) : null
  if (n.at === undefined || f > n.at) { if (!value) return n; const x = leaf(key, value); return bit(key, f) ? join(f, n, x) : join(f, x, n) }
  const right = bit(key, n.at), l = right ? n.l : put(n.l, key, value), r = right ? put(n.r, key, value) : n.r
  return !l ? r : !r ? l : l === n.l && r === n.r ? n : join(n.at, l, r)
}
export class Tree {
  constructor(node = null) { this.node = node }
  set(key, value) { return new Tree(put(this.node, key, eq(value, ZERO) ? null : value)) }
  get(key) { let n = this.node; while (n && n.at !== undefined) n = bit(key, n.at) ? n.r : n.l; return n && eq(n.key, key) ? n.v.h : ZERO }
  root() { return this.node ? hash(lift(this.node.v, this.node.key, top(this.node), 256)) : ZERO }
  /** The compiled proof of these keys, present or not. */
  proof(keys) {
    const ks = [...keys].sort(order).filter((k, i, a) => !i || !eq(k, a[i - 1])), out = []; let gap = 0
    const flush = () => { while (gap > 0) { const n = Math.min(gap, 256); out.push(0x4f, n & 255); gap -= n } }
    const walk = (n, ks, to) => {
      let f = fork(ks[0], ks.at(-1)); if (n) f = Math.max(f, n.at ?? -1, fork(n.key, ks[0]))
      if (f < 0) { flush(); out.push(0x4c); gap = to; return }
      const cut = ks.findIndex(k => bit(k, f)), kl = cut < 0 ? ks : ks.slice(0, cut), kr = cut < 0 ? [] : ks.slice(cut)
      const [l, r] = !n ? [null, null] : n.at === f ? [n.l, n.r] : bit(n.key, f) ? [null, n] : [n, null]
      if (kl.length && kr.length) { walk(l, kl, f); flush(); walk(r, kr, f); flush(); out.push(0x48) }
      else { const [mine, other, k] = kl.length ? [l, r, kl] : [r, l, kr]; walk(mine, k, f); const v = lift(other.v, other.key, top(other), f); flush(); v.zeros ? out.push(0x51, v.zeros & 255, ...v.base, ...v.bits) : out.push(0x50, ...v.h) }
      gap = to - f - 1
    }
    walk(this.node, ks, 256); flush(); return Uint8Array.from(out)
  }
}
