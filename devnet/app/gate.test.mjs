// node --test gate.test.mjs
import test from 'node:test'
import assert from 'node:assert/strict'
import { Readable } from 'node:stream'
import { Gate, addressOf, describe, body } from './gate.mjs'

const from = (ip, headers = {}) => ({ headers, socket: { remoteAddress: ip } })
test('one address and the whole site have a limit, and a new day starts again', () => {
  let t = 1e12; const g = new Gate({ limits: { issue: [2, 3] }, now: () => t })
  g.take('issue', 'a'); g.take('issue', 'a'); assert.throws(() => g.take('issue', 'a'), /this connection/)
  g.take('issue', 'b'); assert.throws(() => g.take('issue', 'c'), /in a day/)
  t += 86400000; g.take('issue', 'a'); g.take('issue', 'c')
  const h = new Gate({ limits: { given: [1, Infinity] } }); h.take('given', 'x'); h.take('given', 'y'); assert.throws(() => h.take('given', 'x'), /already got 1 today/)
})
test('what fails is not counted', async () => {
  const g = new Gate({ limits: { buy: [2, 2], given: [2, Infinity] } }), asks = [['given', 'x'], ['buy', 'a']], no = () => g.count(asks, async () => { throw new Error('too dear') })
  for (let i = 0; i < 5; i++) await assert.rejects(no(), /too dear/)
  assert.equal(await g.count(asks, async () => 7), 7); await g.count(asks, async () => 7); await assert.rejects(g.count(asks, async () => 7), /already got 2/)
  await assert.rejects(g.count([['buy', 'a']], async () => 7), /buys 2 stickers a day/); await assert.rejects(g.count([['given', 'z'], ['buy', 'a']], async () => 7), /buys 2/); g.take('given', 'z'); g.take('given', 'z'); assert.throws(() => g.take('given', 'z'))
})
test('too many calls in a minute', () => {
  let t = 1e12; const g = new Gate({ perMinute: 3, now: () => t }); assert.deepEqual([1, 2, 3, 4].map(() => g.flood('a')), [false, false, false, true]); assert.equal(g.flood('b'), false); t += 60000; assert.equal(g.flood('a'), false)
  const off = new Gate({ on: false, perMinute: 0, limits: { issue: [0, 0] } }); off.take('issue', 'a'); assert.equal(off.flood('a'), false)
})
test('the address comes from the proxy only when there is one', () => {
  assert.equal(addressOf(from('10.0.0.1', { 'x-real-ip': '1.2.3.4' }), true), '1.2.3.4'); assert.equal(addressOf(from('::ffff:10.0.0.1', { 'x-real-ip': '1.2.3.4' }), false), '10.0.0.1')
  const v6 = ip => addressOf(from(ip), false); assert.equal(v6('2001:db8:1:2::1'), v6('2001:0db8:0001:0002:ffff::9')); assert.notEqual(v6('2001:db8:1:2::1'), v6('2001:db8:1:3::1')); assert.equal(v6('2001:db8::1'), '2001:db8:0:0')
})
test('an event may say anything', () => {
  for (const x of ['', 'null', '{', '[]', '7', '{"name":7,"kind":{}}', '{"name":"  \\u0000\\n "}', '\xff\xfe']) assert.deepEqual(describe(Buffer.from(x, 'latin1')), { name: 'A collection with no name', kind: '' }, x)
  assert.equal(describe(undefined).kind, ''); assert.deepEqual(describe(Buffer.from('{"name":"Prints","kind":"collection"}')), { name: 'Prints', kind: 'collection' })
  assert.equal(describe(Buffer.from(JSON.stringify({ name: 'x'.repeat(5000) }))).name.length, 60)
})
test('a body is JSON, an object, and small', async () => {
  const b = s => body(Readable.from([Buffer.from(s)]), 100); assert.deepEqual(await b('{"a":1}'), { a: 1 }); assert.deepEqual(await b(''), {})
  for (const s of ['{', '[]', 'null', '7']) await assert.rejects(b(s), /not JSON/); await assert.rejects(b(JSON.stringify('x'.repeat(200))), /too much/)
})
