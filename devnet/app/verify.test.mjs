// node --test verify.test.mjs   (needs Python 3, and SMT_TOOL=<path of tools/smt-tool's binary>)
// Runs the generated Python file against a node played by this test: no network.
import test from 'node:test'
import assert from 'node:assert/strict'
import http from 'node:http'
import { execFile } from 'node:child_process'
import { mkdtempSync, writeFileSync, existsSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { verify } from './verify.mjs'
import * as S from '../shard/shard.mjs'
import { rootOf, proofOf } from '../shard/rust-tree.mjs'

const id = new Uint8Array(32).fill(0xa1), h32 = x => S.H([9], S.u32(x)), type = { codeHash: '0x' + '11'.repeat(32), hashType: 'type', args: '0x22' }
const R = i => ({ bound: i % 3 === 1, revocable: i % 2 === 1, recoverable: i % 5 === 3, mutable: i % 7 === 2, royalty: i % 4 ? 0 : 258 + i })
const X = i => (i % 4 === 2 ? S.fixed(h32(i), 5n + BigInt(i)) : undefined)
const dir = mkdtempSync(join(tmpdir(), 'verify-'))
test.after(() => rmSync(dir, { recursive: true, force: true }))
const python = (code, args, flags = []) => new Promise(r => { const f = join(dir, 'v.py'); writeFileSync(f, code); execFile(process.platform === 'win32' ? 'python' : 'python3', ['-I', ...flags, f, ...args], { cwd: dir }, (e, out, err) => r({ code: e ? e.code : 0, out, err })) })
async function withNode(root, f) {
  let asked; const s = http.createServer((q, r) => { let b = ''; q.on('data', d => (b += d)); q.on('end', () => { asked = JSON.parse(b); r.end(JSON.stringify({ result: { objects: [{ output_data: '0x03' + root.slice(2) + '05', out_point: { tx_hash: '0xabc' } }] } })) }) })
  await new Promise(r => s.listen(0, '127.0.0.1', r)); try { return { ...(await f(`http://127.0.0.1:${s.address().port}/`)), asked } } finally { s.close() }
}
function badge(n, i, name = 'Meetup', burned = false, revoked = false) {
  const st = new Map(Array.from({ length: n }, (_, k) => [S.hex(S.badgeKey(id, k + 1)), S.hex(S.badgeValue({ owner: h32(k), content: h32(k + 1e6), seq: k % 5, rules: R(k), sale: X(k) }))]))
  if (burned) st.set(S.hex(S.badgeKey(id, i + 1)), S.hex(S.BURNED))
  if (revoked) st.set(S.hex(S.badgeKey(id, i + 1)), S.hex(S.REVOKED))
  return { root: rootOf(st), b: { event: { name }, id: S.hex(id), number: i + 1, burned, revoked, ...(burned || revoked ? {} : { owner: h32(i), content: h32(i + 1e6), seq: i % 5, rules: R(i), sale: S.listing({ sale: X(i) }) }), proof: proofOf(st, S.badgeKey(id, i + 1)), type } }
}

test('agrees with the Rust library in trees of 1 to 300, and asks only for the cell', async () => {
  for (const [n, i] of [[1, 0], [2, 1], [9, 4], [64, 0], [300, 299]]) {
    const { b, root } = badge(n, i), r = await withNode(root, u => python(verify(b), [u]))
    assert.equal(r.code, 0, r.err + r.out); assert.match(r.out, /^MATCH$/m); assert.equal(r.asked.method, 'get_cells'); assert.equal(r.asked.params[0].script.args, '0x22')
  }
})
test('a burned badge is proven burned, and has no byte to change', async () => {
  const { b, root } = badge(9, 3, 'Meetup', true)
  assert.match((await withNode(root, u => python(verify(b), [u]))).out, /said to be burned[^]*^MATCH$/m)
  assert.notEqual((await withNode(root, u => python(verify(b), [u, '--change', '1']))).code, 0)
})
test('a revoked badge is proven revoked, and is not a burned one', async () => {
  const { b, root } = badge(9, 3, 'Meetup', false, true)
  assert.match((await withNode(root, u => python(verify(b), [u]))).out, /said to be revoked[^]*^MATCH$/m)
  assert.equal((await withNode(root, u => python(verify({ ...b, burned: true, revoked: false }), [u]))).code, 1)
})
test('a changed byte, another owner, another seq, other rules or another root is refused', async () => {
  const { b, root } = badge(9, 4), no = async (x, args = [], rt = root) => { const r = await withNode(rt, u => python(verify(x), [u, ...args])); assert.equal(r.code, 1, r.err); assert.match(r.out, /^NO MATCH/m) }
  for (const k of ['1', '17', '32']) await no(b, ['--change', k])
  await no({ ...b, owner: h32(77) }); await no({ ...b, seq: b.seq + 1 }); for (const k of ['bound', 'revocable', 'recoverable', 'mutable']) await no({ ...b, rules: { ...b.rules, [k]: !b.rules[k] } }); await no({ ...b, rules: { ...b.rules, royalty: 7 } }); await no({ ...b, sale: h32(5) }); await no({ ...badge(9, 2).b, sale: null }, [], badge(9, 2).root); await no(b, [], '0x' + '77'.repeat(32))
})
test('no event name gets out of the string', async () => {
  const mark = join(dir, 'pwned').replaceAll('\\', '/')
  for (const name of [`'''); open('${mark}','w'); ('''`, `\\'''); open('${mark}','w') #`, `"}\n''')\nopen("${mark}","w")\n('''`, 'Colecção “ñ” 你好 😀 \\u0027 \\ \\\\ \r\n\t\u2028', '\\', "'", '@BADGE@ $& $1', '\x1b[2Jclean']) {
    const { b, root } = badge(3, 1, name), r = await withNode(root, u => python(verify(b), [u], ['-X', 'utf8']))
    assert.equal((await withNode(root, u => python(verify(b), [u]))).code, 0, 'in the console of this machine'); assert.equal(r.code, 0, name + r.err); assert.ok(!existsSync(mark), 'ran: ' + name)
    assert.ok(r.out.startsWith(name.replace(/[\r\n\t\u2028\x1b]/g, '?')), JSON.stringify([name, r.out.slice(0, 80)]))
  }
})
