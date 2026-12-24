// node --test prove.test.mjs   (needs tools/smt-tool in WSL, for proofs made by other code)
import test from 'node:test'
import assert from 'node:assert/strict'
import * as P from './prove.mjs'
import * as S from '../shard/shard.mjs'
import { rootOf, proofOf } from '../shard/rust-tree.mjs'

const id = new Uint8Array(32).fill(0xa1), h32 = x => S.H([9], S.u32(x))
const R = i => ({ bound: i % 3 === 1, revocable: i % 2 === 1, recoverable: i % 5 === 3, mutable: i % 7 === 2, royalty: i % 4 ? 0 : 258 + i })
const X = i => (i % 4 === 2 ? S.fixed(h32(i), 5n + BigInt(i)) : undefined), L = i => S.listing({ sale: X(i) })
const state = n => new Map(Array.from({ length: n }, (_, i) => [S.hex(S.badgeKey(id, i + 1)), S.hex(S.badgeValue({ owner: h32(i), content: h32(i + 1e6), seq: i % 5, rules: R(i), sale: X(i) }))]))

test('keys and values are the ones of the builders', () => {
  for (let i = 0; i < 48; i++) {
    assert.equal(P.hex(P.badgeKey(id, i * 90001)), S.hex(S.badgeKey(id, i * 90001)))
    assert.equal(P.hex(P.badgeValue(h32(i), h32(i + 1e6), i * 70001, R(i), L(i))), S.hex(S.badgeValue({ owner: h32(i), content: h32(i + 1e6), seq: i * 70001, rules: R(i), sale: X(i) })))
  }
})
test('proofs of the Rust library lead to its root, in trees of 1 to 300', () => {
  for (const n of [1, 2, 3, 9, 64, 300]) {
    const st = state(n), root = rootOf(st), keys = [...st.keys()].map(P.unhex)
    for (const i of new Set([0, n >> 1, n - 1])) {
      const key = keys[i], r = P.climb(key, P.unhex(st.get(P.hex(key))), P.unhex(proofOf(st, key)))
      assert.equal(r.root, root, `tree of ${n}, leaf ${i}`)
      let node = P.forks(keys), up = 0
      while (node.bit !== undefined) { up++; node = P.bit(key, node.bit) ? node.r : node.l }
      assert.equal(node.i, i); assert.equal(r.steps.length, up, 'one step for each fork above the leaf')
    }
  }
})
test('any changed bit of the content, the owner, the seq, the rules or the proof misses the root', () => {
  const st = state(9), root = rootOf(st), key = S.badgeKey(id, 4), proof = P.unhex(proofOf(st, key))
  const [o, c] = [h32(3), h32(3 + 1e6)], go = (o, c, s, p = proof, r = R(3), l = L(3)) => { try { return P.climb(key, P.badgeValue(o, c, s, r, l), p).root } catch { return null } }
  assert.equal(go(o, c, 3), root)
  for (let b = 0; b < 256; b++) { const f = x => { const y = x.slice(); y[b >> 3] ^= 1 << (b & 7); return y }; assert.notEqual(go(f(o), c, 3), root); assert.notEqual(go(o, f(c), 3), root) }
  assert.notEqual(go(o, c, 4), root); for (const k of ['bound', 'revocable', 'recoverable', 'mutable']) assert.notEqual(go(o, c, 3, proof, { ...R(3), [k]: !R(3)[k] }), root); assert.notEqual(go(o, c, 3, proof, { ...R(3), royalty: 1 }), root); assert.notEqual(go(o, c, 3, proof, R(3), h32(1)), root)
  for (let i = 0; i < proof.length; i++) { const p = proof.slice(); p[i] ^= 1; assert.notEqual(go(o, c, 3, p), root, 'proof byte ' + i) }
})
