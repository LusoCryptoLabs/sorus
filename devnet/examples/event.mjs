// A badge for whoever comes to an event: they open a link (put it in a QR code), touch the fingerprint
// reader, and the badge is theirs. No wallet, no CKB, nothing to install.
//   npm install ckb-sorus @ckb-ccc/core
//   KEY=organizer.key CODE=porto27 node event.mjs "CKB Meetup Porto" 200
//   open http://localhost:8080/?code=porto27        (on phones it has to be https, as passkeys ask)
// KEY is a file with the key of a CKB wallet with some test CKB: it organizes, and pays the fees. This server
// sends transactions on testnet as soon as somebody claims.
//
// Everybody who claims while a transaction is on its way goes in the next one, up to 32 at a time, so a
// room full of people takes minutes and not hours. A claim is written to DATA before anything is sent, and one that was
// interrupted is compared with the chain when the next is sent (`once`), so no passkey gets two. The page keeps the passkey it
// made, so a second tap does not make another. Somebody who wants two badges can still use two phones: a badge says that a
// phone had the link, and not who was holding it.
import { createServer } from 'node:http'
import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { ccc } from '@ckb-ccc/core'
import { Sorus, passkeyOwner } from 'ckb-sorus'

export async function event({ sorus, signer, name, max, code, data = 'claims.json' }) {
  const claims = new Map(existsSync(data) ? JSON.parse(readFileSync(data, 'utf8')) : []) // credential -> { owner, number }
  const keep = () => { writeFileSync(data + '.new', JSON.stringify([...claims])); renameSync(data + '.new', data) }
  // bound: it says who was there, so it stays with them
  const me = (await signer.getRecommendedAddressObj()).script, known = (await sorus.collections(me)).find(c => c.name === name)
  const id = known?.id ?? (await sorus.create(signer, { name, max, bound: true }).send()).collection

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
      if (req.method === 'GET' && url.pathname === '/claim') { const c = claims.get(url.searchParams.get('credential')); return c ? json(200, { number: c.number, waiting: [...claims.values()].filter(x => !x.number).length }) : json(404, { error: 'this passkey has not claimed here' }) }
      if (req.method === 'POST' && url.pathname === '/claim') {
        let text = ''; for await (const part of req) if ((text += part).length > 2000) return json(413, { error: 'too long' })
        const { credential, publicKey, code: given } = JSON.parse(text); if (claims.has(credential)) return json(200, { number: claims.get(credential).number })
        if (given !== code) return json(403, { error: 'this link is not the one of the event' })
        if (!/^0x[0-9a-f]{2,512}$/.test(credential)) return json(400, { error: 'no passkey' })
        if (claims.size >= max) return json(410, { error: 'every badge was given' })
        claims.set(credential, { owner: passkeyOwner(publicKey), publicKey, number: null }); keep(); work(); return json(200, { number: null })
      }
      json(404, { error: 'nothing here' })
    } catch (e) { json(400, { error: e.message }) }
  })
  work(); return { server, id, claims }
}

const PAGE = `<!DOCTYPE html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>{{name}}</title>
<style>body{font:18px/1.5 system-ui;margin:0;min-height:100vh;display:grid;place-content:center;gap:16px;padding:24px;box-sizing:border-box;max-width:32em;margin:auto}h1{margin:0;line-height:1.1}button{font:inherit;font-weight:700;min-height:52px;border:0;border-radius:12px;background:#111;color:#fff}button+button{background:#eee;color:#111}p{margin:0}</style>
<h1>{{name}}</h1><p>Get the badge of this event. It is free, and it is yours. Your phone will ask for your finger or your face, as when you unlock it.</p>
<button id="get">Get my badge</button><button id="mine">I already have it</button><p id="say" role="status"></p>
<script type="module">
const say = t => document.getElementById('say').textContent = t, hex = b => '0x' + [...new Uint8Array(b)].map(x => x.toString(16).padStart(2, '0')).join(''), random = n => crypto.getRandomValues(new Uint8Array(n))
async function follow(credential) {
  for (;;) {
    let r, a; try { r = await fetch('/claim?credential=' + credential); a = await r.json() } catch { say('No connection. We keep trying.'); await new Promise(k => setTimeout(k, 3000)); continue }
    if (!r.ok) return say('We found no badge for this passkey.')
    if (a.number) return say('Done. You have number ' + a.number + '.')
    say('It is on its way. ' + (a.waiting > 1 ? a.waiting + ' people are waiting with you. ' : '') + 'You can close this page: the badge will be here when you come back.'); await new Promise(k => setTimeout(k, 3000))
  }
}
const run = f => async () => { const all = document.querySelectorAll('button'); all.forEach(b => b.disabled = true); try { await f() } catch (e) { say(e.name === 'NotAllowedError' ? 'Nothing was done. Try again when you want.' : e.message) } all.forEach(b => b.disabled = false) }
const keep = 'passkey of ' + location.host, kept = () => JSON.parse(localStorage.getItem(keep)) // the one this page made: a passkey is asked for once
async function claim(person) {
  const r = await fetch('/claim', { method: 'POST', body: JSON.stringify({ ...person, code: new URLSearchParams(location.search).get('code') }) }), a = await r.json(); if (!r.ok) throw new Error(a.error); await follow(person.credential)
}
document.getElementById('get').onclick = run(async () => {
  if (kept()) return claim(kept())
  const c = await navigator.credentials.create({ publicKey: { challenge: random(32), rp: { name: '{{name}}' }, user: { id: random(16), name: '{{name}}', displayName: '{{name}}' }, pubKeyCredParams: [{ type: 'public-key', alg: -7 }], authenticatorSelection: { residentKey: 'required', userVerification: 'preferred' } } })
  const person = { credential: hex(c.rawId), publicKey: hex(c.response.getPublicKey().slice(-64)) }; localStorage.setItem(keep, JSON.stringify(person)); await claim(person)
})
document.getElementById('mine').onclick = run(async () => { if (kept()) return claim(kept()); const c = await navigator.credentials.get({ publicKey: { challenge: random(32) } }); await follow(hex(c.rawId)) })
</script></html>`

if (process.argv[1]?.endsWith('event.mjs')) {
  const [name, max = '100'] = process.argv.slice(2), { KEY, CODE, PORT = 8080, DATA } = process.env
  if (!name || !KEY || !CODE) { console.error('KEY=organizer.key CODE=a-code node event.mjs "Name of the event" 100'); process.exit(1) }
  const sorus = Sorus.testnet(), signer = new ccc.SignerCkbPrivateKey(sorus.client, readFileSync(KEY, 'utf8').trim())
  const { server, id } = await event({ sorus, signer, name, max: Number(max), code: CODE, data: DATA })
  server.listen(PORT, () => console.log(`Collection ${id}\nhttp://localhost:${PORT}/?code=${encodeURIComponent(CODE)}`))
}
