// The bots with many people at once, for real, on a throwaway local node: nothing touches testnet.
//   offckb node   (in another shell)      node devnet/app/queue-check.mjs
import { spawn } from 'node:child_process'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { ccc } from '@ckb-ccc/core'
import { local, URL_ } from '../shard/local.mjs'
import { toTx } from '../shard/live.mjs'

const L = await local(), made = await L.shard(), [, org, buyer, user] = L.people, dir = mkdtempSync(join(tmpdir(), 'sorus-q-')), cfg = join(dir, 'cfg.json'), PORT = 8795, at = `http://127.0.0.1:${PORT}`
const secp = await L.client.getKnownScript(ccc.KnownScript.Secp256k1Blake160), type = ccc.Script.from(made.type ?? made), plain = s => ({ codeHash: s.codeHash, hashType: s.hashType, args: s.args })
writeFileSync(cfg, JSON.stringify({ network: 'local', shard: plain(type), deps: L.deps, secp, keys: { org: org.privateKey, buyer: buyer.privateKey } }, (k, v) => (typeof v === 'bigint' ? Number(v) : v)))
const server = spawn(process.execPath, [fileURLToPath(new URL('server.mjs', import.meta.url)), cfg], { env: { ...process.env, PORT, DATA: dir, SEND: '1', PUBLIC: '1', RPC: URL_ } }); let out = '', bad = 0
server.stdout.on('data', d => { out += d }); server.stderr.on('data', d => { out += d })
const ok = (c, m) => { if (!c) bad++; console.log(c ? 'ok  ' : 'FAIL', m) }, post = async (path, o, ip) => { const r = await fetch(at + path, { method: 'POST', headers: { 'x-real-ip': ip }, body: JSON.stringify(o) }); return { status: r.status, ...(await r.json()) } }
const state = async () => (await fetch(at + '/api/state')).json(), until = async (f, s = 90) => { for (let i = 0; i < s * 2; i++) { const r = await state(); if (f(r)) return r; await new Promise(k => setTimeout(k, 500)) } return state() }
try {
  for (let i = 0; i < 240 && !/^ready$/m.test(out); i++) await new Promise(k => setTimeout(k, 500)); if (!/^ready$/m.test(out)) throw new Error(out)
  const first = await state(), porto = r => r.events.find(e => e.name === 'CKB Meetup Porto'); ok(first.bots.on && first.events.length === 4, `the collections were made: ${first.events.map(e => e.name).join(', ')}`)
  const to = i => '0x' + i.toString(16).padStart(2, '0').repeat(32), t0 = Date.now(), all = await Promise.all(Array.from({ length: 50 }, (_, i) => post('/api/bot', { do: 'issue', to: to(i + 1) }, '8.8.8.' + i)))
  ok(all.every(r => r.status === 200 && /^0x/.test(r.tx)), `50 people ask at once: ${all.filter(r => r.tx).length} answers in ${Date.now() - t0} ms`); ok(new Set(all.map(r => r.tx)).size <= 4, `in ${new Set(all.map(r => r.tx)).size} transactions`)
  const s = await until(r => porto(r).issued >= 50), have = new Set(s.badges.filter(b => b.id === porto(s).id).map(b => b.owner)); ok(porto(s).issued === 50 && have.size === 50 && Array.from({ length: 50 }, (_, i) => have.has(to(i + 1))).every(Boolean), `each has one, and no more: ${porto(s).issued}`)
  // someone else takes the cell while the bot asks for it
  const pebbles = s.events.find(e => e.name === 'Pebbles'), addr = (await user.getRecommendedAddressObj()).script, me = addr.hash()
  const b = await post('/api/build', { kind: 'mint', id: pebbles.id, me }, '8.8.9.1'), tx = toTx(b); await tx.completeFeeBy(user, 1000n)
  const [w, i] = await Promise.all([user.sendTransaction(tx).then(() => 'sent', e => e.message.slice(0, 80)), post('/api/bot', { do: 'issue', to: to(200) }, '8.8.9.2')])
  const s2 = await until(r => porto(r).issued >= 51); ok(i.status === 200 && porto(s2).issued === 51, `the bot tries again when a wallet takes the cell (wallet: ${w}; bot: ${i.status} ${i.error ?? ''}; pebbles ${s2.events.find(e => e.name === 'Pebbles').issued})`)
  ok(/^sent/.test(w) && s2.events.find(e => e.name === 'Pebbles').issued === 1, 'and the wallet keeps its place')
  for (let n = 0; n < 2; n++) { const r = await post('/api/bot', { do: 'offer' }, '8.8.9.3'); ok(r.status === 200, 'an offer: ' + (r.error ?? 'sent')) }
  const s3 = await until(r => r.badges.filter(b => b.listing).length >= 2), sale = s3.badges.find(b => b.listing); ok(sale?.listing.price === '10000000000', 'at 100 CKB')
  const buy = await post('/api/bot', { do: 'buy', id: sale.id, number: sale.number }, '8.8.9.3'); ok(buy.status === 200, 'the bot buys it: ' + (buy.error ?? 'sent')); const s4 = await until(r => r.badges.filter(b => b.listing).length < 2); ok(s4.badges.find(b => b.id === sale.id && b.number === sale.number).owner === s4.bots.buyer, 'and owns it')
  for (let n = 0; n < 5; n++) await post('/api/bot', { do: 'issue', to: to(201) }, '8.8.9.4'); const six = await post('/api/bot', { do: 'issue', to: to(201) }, '8.8.9.4'); ok(six.status === 400 && /one person today/.test(six.error), 'the sixth for one address is refused: ' + six.error)
} catch (e) { bad++; console.log('BROKEN', e.message) }
server.kill(); if (bad) console.log(out.slice(-1500)); console.log('failed', bad); process.exit(bad ? 1 : 0)
