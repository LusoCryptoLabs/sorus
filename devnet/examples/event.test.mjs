// The event example on a throwaway local node: eight people claim at once in a browser, seven with a Cellula Wallet and one
// with JoyID, both played by this test, and the server is stopped in the middle.   PLAYWRIGHT=<path to playwright> node --test examples/event.test.mjs
import test from 'node:test'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { existsSync, mkdtempSync, symlinkSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { ccc } from '@ckb-ccc/core'
import { local } from '../shard/local.mjs'

// the example imports the package by its name, as an app does: here it is built and linked
const here = p => fileURLToPath(new URL(p, import.meta.url)), { build } = await import('esbuild')
await build({ entryPoints: [here('../sdk/index.mjs')], bundle: true, format: 'esm', target: 'es2022', outfile: here('../sdk/dist/index.js'), external: ['@ckb-ccc/core', '@noble/*'], logLevel: 'error' })
if (!existsSync(here('../node_modules/ckb-sorus'))) symlinkSync(here('../sdk'), here('../node_modules/ckb-sorus'), 'junction')
const { Sorus } = await import('ckb-sorus'), { event } = await import('./event.mjs')

test('a room claims, the server falls, and nobody gets two or none', async () => {
  const { client, people, deps, shard } = await local(), type = await shard(), sorus = new Sorus({ client, shard: type, deps }), signer = people[7], data = join(mkdtempSync(join(tmpdir(), 'event-')), 'claims.json')
  const start = async (s = signer) => { const e = await event({ sorus: new Sorus({ client, shard: type, deps }), signer: s, name: 'Room', max: 9, code: 'abc', data }); await new Promise(r => e.server.listen(port, r)); port = e.server.address().port; return e }
  let port = 0, sent = 0
  // the node takes the first issue, and this server never hears of it
  const falls = Object.create(signer, { sendTransaction: { value: async tx => { const h = await signer.sendTransaction(tx); if (++sent === 2) throw new Error('fetch failed'); return h } } })
  let e = await start(falls); const b = await createRequire(import.meta.url)(process.env.PLAYWRIGHT ?? 'playwright').chromium.launch()
  // the window of the wallet: it says it is ready, and answers with the address of this person, or with a no
  const wallet = answer => `<script>addEventListener('message', e => { if (e.data.kind === 'connect') opener.postMessage({ type: 'cellula-wallet', v: 1, ...${JSON.stringify(answer)} }, '*') }); opener.postMessage({ type: 'cellula-wallet', v: 1, kind: 'ready' }, '*')</script>`
  const theirs = await Promise.all(Array.from({ length: 8 }, () => new ccc.SignerCkbPrivateKey(client, ccc.hexFrom(crypto.getRandomValues(new Uint8Array(32)))).getRecommendedAddressObj()))
  try {
    const pages = await Promise.all(theirs.map(async (at, i) => {
      const c = await b.newContext({ viewport: { width: 390, height: 844 } }), p = await c.newPage()
      p.answers = async answer => { await c.unrouteAll(); await c.route('https://app.testnet.cellula.id/**', r => r.fulfill({ contentType: 'text/html', body: wallet(answer) })) }
      await p.answers({ kind: 'linked', addresses: [at.toString()] }); await p.goto(`http://localhost:${port}/?code=abc`)
      p.wallet = i === 7 ? '#joyid' : '#cellula'; if (i === 7) await c.route('https://testnet.joyid.dev/**', r => r.fulfill({ contentType: 'text/html', body: `<script>opener.postMessage({ type: 'Auth', data: { address: '${at}', pubkey: '02'.repeat(33), keyType: 'main_key' } }, '*')</script>` })); return p
    }))
    const p = pages[0], yes = { kind: 'linked', addresses: [theirs[0].toString()] }
    await p.goto(`http://localhost:${port}/?code=wrong`); await p.click('#cellula'); await p.getByText('not the one of the event').waitFor(); await p.goto(`http://localhost:${port}/?code=abc`)
    await p.answers({ kind: 'refused', reason: 'you said no' }); await p.click('#cellula'); await p.getByText('you said no').waitFor()
    await p.answers({ kind: 'linked', addresses: ['ckt1nothing'] }); await p.click('#cellula'); await p.waitForFunction(() => !document.getElementById('cellula').disabled); assert.notEqual(await p.textContent('#say'), 'Go on in your wallet.'); assert.equal(e.claims.size, 0); await p.answers(yes)
    await Promise.all(pages.map(p => p.click(p.wallet))); await new Promise(r => setTimeout(r, 4000)); e.server.closeAllConnections(); await new Promise(r => e.server.close(r))
    // half of them come back in a browser that kept nothing, and connect again
    e = await start(); await Promise.all(pages.map(async (p, i) => { if (i > 3) await p.evaluate(() => localStorage.clear()); await p.reload(); if (i > 3) await p.click(p.wallet); await p.getByText('is in your wallet').waitFor({ timeout: 180000 }) }))
    const all = await sorus.badgesIn(e.id); assert.equal(e.claims.size, 8); assert.deepEqual(all.map(x => x.owner).sort(), theirs.map(x => x.script.hash()).sort()); assert.ok(all.every(x => x.rules.bound))
  } finally { await b.close(); e.server.closeAllConnections(); e.server.close() }
  setTimeout(() => process.exit(), 500)
})
