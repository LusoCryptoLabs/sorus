// node --test server.test.mjs   (reads the testnet; sends nothing)
// The server as strangers reach it: public, with no keys, so the bots are off.
import test from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const PORT = 8793, at = `http://127.0.0.1:${PORT}`, data = mkdtempSync(join(tmpdir(), 'sorus-')), env = { ...process.env, PORT, DATA: data, PUBLIC: '1', SEND: '1' }
for (const k of ['ORG_KEY', 'BOT_KEY', 'WALLET_SDK', 'TLS_PORT', 'CREATE']) delete env[k]
const server = spawn(process.execPath, [fileURLToPath(new URL('server.mjs', import.meta.url))], { env })
test.after(() => { server.kill(); rmSync(data, { recursive: true, force: true }) })
test.before(() => new Promise((ok, no) => { let out = ''; server.stdout.on('data', d => { out += d; if (/^ready$/m.test(out)) ok() }); server.on('exit', c => no(new Error('stopped ' + c + out))) }))
const post = (path, o, ip = '9.9.9.1') => fetch(at + path, { method: 'POST', headers: { 'content-type': 'application/json', 'x-real-ip': ip }, body: typeof o === 'string' ? o : JSON.stringify(o) })

test('every page answers in English, with its policy', async () => {
  for (const p of ['/', '/mine', '/how', '/b/example', '/b/picture', '/b/example/sums']) { const r = await fetch(at + p), t = await r.text(); assert.equal(r.status, 200, p); assert.match(t, /<html lang="en">/); assert.match(r.headers.get('content-security-policy'), /script-src 'self' 'sha256-/) }
  const lost = await fetch(at + '/nothing', { headers: { accept: 'text/html' } }); assert.equal(lost.status, 404); assert.match(await lost.text(), /There is nothing here/)
  assert.equal((await fetch(at + '/server.mjs')).status, 404); assert.equal((await fetch(at + '/site.json')).status, 404); assert.equal((await fetch(at + '/lib/hashes/..%2f..%2fserver.mjs')).status, 404)
})
test('a file is asked for again only when it changes', async () => {
  const a = await fetch(at + '/ui.css'), tag = a.headers.get('etag'); assert.ok(tag); const b = await fetch(at + '/ui.css', { headers: { 'if-none-match': tag } }); assert.equal(b.status, 304)
})
test('the album shows the collections of its organizer, and the bots are off', async () => {
  const s = await (await fetch(at + '/api/state')).json(); assert.equal(s.bots.on, false); assert.equal(s.send, true); assert.ok(s.events.length >= 4); assert.ok(s.badges.length)
  for (const [p, o] of [['/api/bot', { do: 'issue', to: '0x' + '11'.repeat(32) }], ['/api/relay', {}]]) { const r = await post(p, o); assert.equal(r.status, 400); assert.match((await r.json()).error, /bots are off/) }
  assert.equal((await post('/api/year', { login: 'x', year: 2026 }, '9.9.9.2')).status, 404)
})
test('a wallet gets a transaction to sign for its own mint, and nothing is sent', async () => {
  const s = await (await fetch(at + '/api/state')).json(), e = s.events.find(e => e.open && e.issued < e.max); if (!e) return
  const r = await post('/api/build', { kind: 'mint', id: e.id, me: '0x' + '22'.repeat(32) }), b = await r.json(); assert.equal(r.status, 200, b.error); assert.match(b.action, /^0x/); assert.equal(b.pay[0]?.amount ?? '0', e.price)
})
test('bad requests are refused and the server goes on', async () => {
  const ip = '9.9.9.3'
  for (const x of ['{', '[]', 'x'.repeat(70000), {}, { kind: 'transfer', me: '0x', id: 5, number: 'a' }, { kind: 'mint', id: '0x' + 'ab'.repeat(32), me: '0x' + '22'.repeat(32) }]) assert.ok((await post('/api/build', x, ip)).status >= 400)
  for (const p of ['/api/badge', '/api/badge?ref=zz&n=1', '/api/owner', '/verify.py?id=0x&n=1', '/b/deadbeef/0']) assert.ok((await fetch(at + p)).status >= 400, p)
  assert.equal((await fetch(at + '/api/state')).status, 200)
})
test('an address that asks too fast has to wait, and others do not', async () => {
  const r = await Promise.all(Array.from({ length: 190 }, () => post('/api/bot', {}, '9.9.9.4'))); assert.equal(r.filter(x => x.status === 429).length, 10); assert.equal((await post('/api/bot', {}, '9.9.9.5')).status, 400)
})
