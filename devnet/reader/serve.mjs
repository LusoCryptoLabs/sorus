// A reader over HTTP. Anyone can run one: it needs a CKB node with its indexer, and holds no key.
//   CKB_RPC=http://127.0.0.1:8114 node reader/serve.mjs shard/testnet-v3.json
// PORT (8790), HOST (127.0.0.1), STEPS (where the steps read are kept), EVERY (seconds between looks, 4)
import { createServer } from 'node:http'
import { readFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { Node, Reader } from './reader.mjs'

const HASH = /^0x[0-9a-f]{64}$/, NUMBER = /^[1-9]\d{0,9}$/
/** The answer to a path, null when there is nothing there. */
export function route(r, path, after = 0) {
  const [v, what, id, n] = path.split('/').slice(1); if (v !== 'v1' || (id && !HASH.test(id)) || (n && (!NUMBER.test(n) || +n > 0xffffffff)) || path.split('/').length > 5) return null
  if (what === 'shard' && !id) return r.about()
  if (what === 'owner' && id && !n) return r.owner(id, after)
  if (what === 'collections' && !id) return r.collections(after)
  if (what === 'collection' && id && !n) return r.collection(id)
  if (what === 'sticker' && id && n) return r.sticker(id, +n)
  if (what === 'proof' && id && n) return r.proof(id, +n)
  return null
}
export function serve(r) {
  return createServer((req, res) => {
    const say = (code, x) => { res.writeHead(code, { 'content-type': 'application/json; charset=utf-8', 'access-control-allow-origin': '*', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' }); res.end(JSON.stringify(x)) }
    try {
      if (req.method !== 'GET') return say(405, { error: 'only GET' }); if (!r.steps.length) return say(503, { error: 'still reading the chain' })
      const [path, query] = req.url.split('?'), after = new URLSearchParams(query).get('after') ?? '0'; if (!/^\d{1,9}$/.test(after)) return say(400, { error: 'after is a number' })
      const a = route(r, path, +after); say(a ? 200 : 404, a ?? { error: 'not here' })
    } catch (e) { console.error(e); say(500, { error: 'could not answer' }) }
  })
}
if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const { CKB_RPC = 'http://127.0.0.1:8114', PORT = 8790, HOST = '127.0.0.1', EVERY = 4 } = process.env, cfg = JSON.parse(readFileSync(process.argv[2], 'utf8'))
  const r = new Reader(new Node(CKB_RPC), cfg.shard, process.env.STEPS ?? `steps-${cfg.shard.args.slice(2, 12)}.jsonl`).open()
  const look = async () => { const t = Date.now(); try { if (await r.sync()) console.log(new Date().toISOString(), r.steps.length, 'transactions,', r.view.badges.size, 'stickers, root', r.about().at.root, Date.now() - t, 'ms') } catch (e) { console.error(new Date().toISOString(), e.message) } setTimeout(look, EVERY * 1000) }
  serve(r).listen(PORT, HOST, () => console.log(`http://${HOST}:${PORT}/v1/shard`)); look()
}
