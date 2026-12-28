// A badge for whoever comes to an event: they open a link (put it in a QR code), connect their wallet, and
// the badge goes to it. They need no CKB. The page offers the Cellula Wallet and JoyID, which both open with a fingerprint.
//   npm install ckb-sorus @ckb-ccc/core @ckb-ccc/joy-id cellula-sdk esbuild
//   KEY=organizer.key CODE=porto27 node event.mjs "CKB Meetup Porto" 200
//   npx local-ssl-proxy --source 8443 --target 8080        (wallets answer only a page with https: this is for a try)
//   open https://localhost:8443/?code=porto27
// KEY is a file with the key of a wallet with test CKB, which pays the fees. Each claim sends a transaction on testnet.
// Everybody who claims while a transaction is on its way goes in the next one, up to 32 at a time, so a
// room full of people takes minutes and not hours. A claim is written to DATA before anything is sent, and one that was cut
// is compared with the chain when the next is sent (`once`), so no address gets two. A person can still use two wallets.
import { createServer } from 'node:http'
import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { ccc } from '@ckb-ccc/core'
import { Sorus } from 'ckb-sorus'
import { build } from 'esbuild'

export async function event({ sorus, signer, name, max, code, data = 'claims.json' }) {
  const claims = new Map(existsSync(data) ? JSON.parse(readFileSync(data, 'utf8')) : []) // address -> { owner, number }
  const keep = () => { writeFileSync(data + '.new', JSON.stringify([...claims])); renameSync(data + '.new', data) }
  // bound: it says who was there, so it stays with them
  const me = (await signer.getRecommendedAddressObj()).script, known = (await sorus.collections(me)).find(c => c.name === name)
  const id = known?.id ?? (await sorus.create(signer, { name, max, bound: true }).send()).collection

  const { outputFiles: [script] } = await build({ stdin: { contents: SCRIPT, resolveDir: import.meta.dirname }, bundle: true, format: 'esm', minify: true, write: false, logLevel: 'error' })
  let working = false
  async function work() {
    if (working) return; working = true
    try {
      for (;;) {
        const has = new Map((await sorus.badgesIn(id)).map(b => [b.owner, b.number])) // the chain is what counts
        for (const c of claims.values()) c.number ??= has.get(c.owner) ?? null; keep()
        const next = [...new Set([...claims.values()].filter(c => !c.number).map(c => c.owner))].slice(0, 32); if (!next.length) break
        const { numbers } = await sorus.issue(signer, id, next, { once: true }).send(); console.log(`issued ${numbers.length}, up to number ${numbers.at(-1)}`)
      }
    } catch (e) {
      console.error(e.code, e.message); if (e.code !== 'full') setTimeout(work, e.code === 'exists' ? 1000 : 15000) // the claims are kept: look at the chain and go on
    } finally { working = false }
  }

  const server = createServer(async (req, res) => {
    const json = (n, x) => res.writeHead(n, { 'content-type': 'application/json' }).end(JSON.stringify(x)), url = new URL(req.url, 'http://x')
    try {
      if (req.method === 'GET' && url.pathname === '/') return res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }).end(PAGE.replaceAll('{{name}}', name.replace(/[<&]/g, c => `&#${c.charCodeAt(0)};`)))
      if (req.method === 'GET' && url.pathname === '/page.js') return res.writeHead(200, { 'content-type': 'text/javascript' }).end(script.text)
      if (req.method === 'GET' && url.pathname === '/claim') { const c = claims.get(url.searchParams.get('address')); return c ? json(200, { number: c.number, waiting: [...claims.values()].filter(x => !x.number).length }) : json(404, { error: 'this wallet has not claimed here' }) }
      if (req.method === 'POST' && url.pathname === '/claim') {
        let text = ''; for await (const part of req) if ((text += part).length > 2000) return json(413, { error: 'too long' })
        const { address, code: given } = JSON.parse(text); if (claims.has(address)) return json(200, {})
        if (given !== code) return json(403, { error: 'this link is not the one of the event' })
        const { script: lock } = await ccc.Address.fromString(address, sorus.client) // throws for an address of another network
        if (claims.size >= max) return json(410, { error: 'every badge was given' })
        claims.set(address, { owner: lock.hash(), number: null }); keep(); work(); return json(200, {})
      }
      json(404, { error: 'nothing here' })
    } catch (e) { json(400, { error: e.message }) }
  })
  work(); return { server, id, claims }
}

const PAGE = `<!DOCTYPE html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>{{name}}</title>
<style>body{font:18px/1.5 system-ui;margin:0;min-height:100vh;display:grid;place-content:center;gap:16px;padding:24px;box-sizing:border-box;max-width:32em;margin:auto}h1{margin:0;line-height:1.1}button{font:inherit;font-weight:700;min-height:52px;border:0;border-radius:12px;background:#111;color:#fff}button+button{background:#eee;color:#111}p{margin:0}</style>
<h1>{{name}}</h1><p>Get the badge of this event. It is free, and it goes to your wallet. You need no CKB.</p>
<button id="cellula">Cellula Wallet</button><button id="joyid">JoyID</button><p id="say" role="status"></p>
<script type="module" src="/page.js"></script></html>`

const SCRIPT = `import { ccc } from '@ckb-ccc/core'
import { JoyId } from '@ckb-ccc/joy-id'
import { askWallet, cellulaWalletPlaceOf } from 'cellula-sdk'
const client = new ccc.ClientPublicTestnet(), name = document.title, say = t => document.getElementById('say').textContent = t
// Each one opens the wallet, which asks the person, and answers with an address. Nothing is signed.
const wallets = {
  cellula: async () => (await askWallet({ kind: 'connect' }, cellulaWalletPlaceOf(client, { wallet: 'https://app.testnet.cellula.id' }))).addresses[0],
  joyid: async () => { const s = new JoyId.CkbSigner(client, name, location.origin + '/favicon.ico'); await s.connect(); return s.getRecommendedAddress() },
}
async function follow(address) {
  for (;;) {
    let r, a; try { r = await fetch('/claim?address=' + address); a = await r.json() } catch { say('No connection. We keep trying.'); await new Promise(k => setTimeout(k, 3000)); continue }
    if (!r.ok) return say('')
    if (a.number) return say('Done. Number ' + a.number + ' is in your wallet.')
    say('It is on its way to your wallet. ' + (a.waiting > 1 ? a.waiting + ' people are waiting with you. ' : '') + 'You can close this page.'); await new Promise(k => setTimeout(k, 3000))
  }
}
const all = document.querySelectorAll('button'), kept = 'address at ' + name, run = async f => { all.forEach(b => b.disabled = true); try { await f() } catch (e) { say(e.message) } all.forEach(b => b.disabled = false) }
all.forEach(b => b.onclick = () => run(async () => {
  say('Go on in your wallet.'); const address = await wallets[b.id]()
  const r = await fetch('/claim', { method: 'POST', body: JSON.stringify({ address, code: new URLSearchParams(location.search).get('code') }) }), a = await r.json(); if (!r.ok) throw new Error(a.error)
  localStorage.setItem(kept, address); await follow(address)
}))
if (location.protocol !== 'https:') say('Wallets answer only a page with https.')
if (localStorage.getItem(kept)) run(() => follow(localStorage.getItem(kept))) // a page opened again goes on where it was
`

if (process.argv[1]?.endsWith('event.mjs')) {
  const [name, max = '100'] = process.argv.slice(2), { KEY, CODE, PORT = 8080, DATA } = process.env
  if (!name || !KEY || !CODE) { console.error('KEY=organizer.key CODE=a-code node event.mjs "Name of the event" 100'); process.exit(1) }
  const sorus = Sorus.testnet(), signer = new ccc.SignerCkbPrivateKey(sorus.client, readFileSync(KEY, 'utf8').trim())
  const { server, id } = await event({ sorus, signer, name, max: Number(max), code: CODE, data: DATA })
  server.listen(PORT, () => console.log(`Collection ${id}\nhttp://localhost:${PORT}/?code=${encodeURIComponent(CODE)}`))
}
