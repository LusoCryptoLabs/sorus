// The event example on a throwaway local node: eight people claim at once in a browser, each with a passkey, and the
// server is stopped in the middle.   PLAYWRIGHT=<path to playwright> node --test examples/event.test.mjs
import test from 'node:test'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { existsSync, mkdtempSync, symlinkSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { local } from '../shard/local.mjs'

// the example imports the package by its name, as an app does: here it is built and linked
const here = p => fileURLToPath(new URL(p, import.meta.url)), { build } = await import('esbuild')
await build({ entryPoints: [here('../sdk/index.mjs')], bundle: true, format: 'esm', target: 'es2022', outfile: here('../sdk/dist/index.js'), external: ['@ckb-ccc/core', '@noble/*'], logLevel: 'error' })
if (!existsSync(here('../node_modules/ckb-sorus'))) symlinkSync(here('../sdk'), here('../node_modules/ckb-sorus'), 'junction')
const { Sorus, passkeyOwner } = await import('ckb-sorus'), { event } = await import('./event.mjs')

test('a room claims, the server falls, and nobody gets two or none', async () => {
  const { client, people, deps, shard } = await local(), type = await shard(), sorus = new Sorus({ client, shard: type, deps }), signer = people[7], data = join(mkdtempSync(join(tmpdir(), 'event-')), 'claims.json')
  const start = async (s = signer) => { const e = await event({ sorus: new Sorus({ client, shard: type, deps }), signer: s, name: 'Room', max: 9, code: 'abc', data }); await new Promise(r => e.server.listen(port, r)); port = e.server.address().port; return e }
  let port = 0, sent = 0
  // the node takes the first issue, and this server never hears of it
  const falls = Object.create(signer, { sendTransaction: { value: async tx => { const h = await signer.sendTransaction(tx); if (++sent === 2) throw new Error('fetch failed'); return h } } })
  let e = await start(falls); const b = await createRequire(import.meta.url)(process.env.PLAYWRIGHT ?? 'playwright').chromium.launch()
  try {
    const pages = await Promise.all(Array.from({ length: 8 }, async () => {
      const p = await (await b.newContext({ viewport: { width: 390, height: 844 } })).newPage(), cdp = await p.context().newCDPSession(p); await cdp.send('WebAuthn.enable'); const { authenticatorId } = await cdp.send('WebAuthn.addVirtualAuthenticator', { options: { protocol: 'ctap2', transport: 'internal', hasResidentKey: true, hasUserVerification: true, isUserVerified: true } })
      p.passkeys = async () => (await cdp.send('WebAuthn.getCredentials', { authenticatorId })).credentials.length; await p.goto(`http://localhost:${port}/?code=abc`); return p
    }))
    await pages[0].goto(`http://localhost:${port}/?code=wrong`); await pages[0].click('#get'); await pages[0].getByText('not the one of the event').waitFor(); await pages[0].goto(`http://localhost:${port}/?code=abc`)
    await Promise.all(pages.map(p => p.click('#get'))); await new Promise(r => setTimeout(r, 4000)); e.server.closeAllConnections(); await new Promise(r => e.server.close(r))
    e = await start(); await Promise.all(pages.map(async (p, i) => { await p.reload(); if (i > 3) await p.evaluate(() => localStorage.clear()); await p.click(i > 1 ? '#mine' : '#get'); await p.getByText('Done. You have number').waitFor({ timeout: 180000 }) }))
    // two taps, a refused link and a page opened again still leave one passkey for each phone
    assert.deepEqual(await Promise.all(pages.map(p => p.passkeys())), Array(8).fill(1))
    const all = await sorus.badgesIn(e.id), owners = [...e.claims.values()].map(c => passkeyOwner(c.publicKey)); assert.equal(e.claims.size, 8); assert.deepEqual(all.map(x => x.owner).sort(), owners.sort()); assert.ok(all.every(x => x.rules.bound))
  } finally { await b.close(); e.server.closeAllConnections(); e.server.close() }
  setTimeout(() => process.exit(), 500)
})
