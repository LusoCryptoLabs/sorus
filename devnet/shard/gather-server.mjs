// The gatherer behind a door: people hand over signed intents and ask how theirs stand.
//   POST /intents      one intent or a list, in JSON; answers with a ticket for each
//   GET  /tickets/ID   { state: waiting | sent | done | refused, why, tx, block }
//   GET  /             how many wait, how warm each cell is
// 32 byte values and `auth` are hex; the amounts of a sale are decimal strings. Nothing here is
// secret: an intent is a signed text that anyone may send.
import http from 'node:http'
import { bytes } from './shard.mjs'

const HEX = /^0x([0-9a-f]{2})*$/i, KINDS = ['transfer', 'list', 'unlist', 'burn', 'export', 'swap'], MAX_BODY = 2_000_000, MAX_WAITING = 20_000
const h32 = (x, k) => { if (typeof x !== 'string' || x.length !== 66 || !HEX.test(x)) throw new Error(`${k} must be 32 bytes in hex`); return bytes(x) }
const whole = (x, k, max) => { if (!Number.isInteger(x) || x < 0 || x > max) throw new Error(`${k} is not a number that fits`); return x }
const sig = (x, k) => { if (typeof x !== 'string' || !HEX.test(x) || x.length > 6000 || x.length < 60) throw new Error(`${k} is not a signature`); return bytes(x) }
/** An intent as people send it, checked for shape only; the gatherer checks what it says. */
export function parse(j) {
  if (!j || typeof j !== 'object' || !KINDS.includes(j.kind)) throw new Error('kind must be one of ' + KINDS.join(', '))
  const u32 = 0xffffffff, i = { kind: j.kind, lane: whole(j.lane, 'lane', 1e4), id: h32(j.id, 'id'), number: whole(j.number, 'number', u32), seq: whole(j.seq, 'seq', u32), auth: sig(j.auth, 'auth') }
  if (j.kind === 'transfer') i.to = h32(j.to, 'to'); if (j.kind === 'export') i.dest = h32(j.dest, 'dest')
  if (j.kind === 'swap') Object.assign(i, { id2: h32(j.id2, 'id2'), number2: whole(j.number2, 'number2', u32), seq2: whole(j.seq2, 'seq2', u32), auth2: sig(j.auth2, 'auth2') })
  if (j.kind === 'list') { const s = j.sale ?? {}, big = k => { if (!/^\d{1,29}$/.test(s[k] ?? '')) throw new Error(`sale.${k} must be a decimal string`); const n = BigInt(s[k]); if (n < 1n || n >= 1n << 96n) throw new Error(`sale.${k} is out of range`); return n }; i.sale = { payTo: h32(s.payTo, 'sale.payTo'), only: h32(s.only, 'sale.only'), currency: h32(s.currency, 'sale.currency'), start: big('start'), end: big('end'), t0: whole(s.t0, 'sale.t0', Number.MAX_SAFE_INTEGER), t1: whole(s.t1, 'sale.t1', Number.MAX_SAFE_INTEGER) }; const x = i.sale; if (/^0+$/.test(s.payTo.slice(2)) || !(x.start === x.end ? !x.t0 && !x.t1 : x.end < x.start && x.t0 < x.t1 && x.t1 - x.t0 < 2 ** 32)) throw new Error('the sale is malformed') }
  return i
}
export function serve(gatherer, port, host = '127.0.0.1') {
  const show = t => ({ id: t.id, state: t.state, why: t.why, tx: t.tx, block: t.block })
  const server = http.createServer((req, res) => {
    const say = (code, body) => { res.writeHead(code, { 'content-type': 'application/json', 'cache-control': 'no-store', 'access-control-allow-origin': '*', 'access-control-allow-headers': 'content-type' }); res.end(JSON.stringify(body)) }, path = req.url.split('?')[0]
    if (req.method === 'OPTIONS') return say(204, {})
    if (req.method === 'GET' && path === '/') return say(200, gatherer.report())
    if (req.method === 'GET' && path.startsWith('/tickets/')) { const t = gatherer.tickets.get(path.slice(9)); return t ? say(200, show(t)) : say(404, { error: 'no such ticket' }) }
    if (req.method !== 'POST' || path !== '/intents') return say(404, { error: 'not found' })
    let body = '', over = false; req.on('data', d => { body += d; if (body.length > MAX_BODY && !over) { over = true; say(413, { error: 'too much at once' }); req.destroy() } })
    req.on('end', () => {
      if (over) return; let list; try { const j = JSON.parse(body); list = Array.isArray(j) ? j : [j] } catch { return say(400, { error: 'not JSON' }) }
      if (gatherer.report().waiting + list.length > MAX_WAITING) return say(503, { error: 'too many are waiting, try again soon' })
      say(200, list.map(j => { try { return show(gatherer.submit(parse(j))) } catch (e) { return { state: 'refused', why: e.message } } }))
    })
  })
  return new Promise(r => server.listen(port, host, () => r(server)))
}
