// node --test smt.test.mjs   (compares with the Rust library: SMT_TOOL=<path of tools/smt-tool's binary>)
import test from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { Tree } from './smt.mjs'
import { hex } from './shard.mjs'
import { TOOL } from './rust-tree.mjs'

const rust = lines => execFileSync(...TOOL, { input: lines.join('\n') + '\n', encoding: 'utf8', maxBuffer: 1 << 28 }).trim().split('\n').map(l => l.trim().split(' ')[1])
const r32 = () => new Uint8Array(randomBytes(32)), ZERO = new Uint8Array(32)

test('roots and proofs are those of the Rust library, for present and absent keys', () => {
  const input = [], want = []
  // the tool keeps one tree, so it only grows; each round adds leaves and proves some keys
  let t = new Tree(); const known = []
  for (const add of [0, 1, 1, 2, 5, 30, 200, 800]) {
    for (let i = 0; i < add; i++) { const k = r32(), v = r32(); t = t.set(k, v); known.push(k); input.push(`set ${hex(k)} ${hex(v)}`) }
    input.push('root'); want.push(hex(t.root()))
    for (const [present, absent] of [[1, 0], [0, 1], [2, 1], [3, 3], [32, 33]]) {
      const ks = [...Array(Math.min(present, known.length))].map(() => known[Math.floor(Math.random() * known.length)]).concat([...Array(absent)].map(r32)); if (!ks.length) continue
      const uniq = [...new Map(ks.map(k => [hex(k), k])).values()]
      input.push('prove ' + uniq.map(hex).join(' ')); want.push(hex(t.proof(uniq)))
      input.push(`verify ${hex(t.root())} ${hex(t.proof(uniq))} ${uniq.map(k => hex(k) + ' ' + hex(t.get(k))).join(' ')}`); want.push('true')
    }
  }
  const got = rust(input); assert.equal(got.length, want.length); got.forEach((g, i) => assert.equal(g, want[i], 'line ' + i))
})
test('a changed value moves the root and a removed key gives the tree without it', () => {
  let t = new Tree(); const ks = [...Array(60)].map(r32); for (const k of ks) t = t.set(k, k)
  const before = hex(t.root()), more = r32(); assert.notEqual(hex(t.set(more, more).root()), before); assert.equal(hex(t.set(more, more).set(more, ZERO).root()), before); assert.equal(hex(t.root()), before)
  let all = t; for (const k of ks) all = all.set(k, ZERO); assert.equal(hex(all.root()), hex(ZERO))
  assert.equal(hex(t.set(ks[0], more).set(ks[0], ks[0]).root()), before); assert.equal(hex([...ks].reverse().reduce((x, k) => x.set(k, k), new Tree()).root()), before)
})
