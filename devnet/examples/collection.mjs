// Your first collection, on testnet: makes it in the shared shard and issues one badge of it.
//   node examples/collection.mjs "My meetup"                    builds it and has a node check it, sends nothing
//   SEND=1 node examples/collection.mjs "My meetup"             sends it
//   SEND=1 node examples/collection.mjs "My meetup" ckt1...     the badge goes to that address
// Run it again with the same name and it issues the next number.
// The first run makes a key in examples/testnet.key, for test coins only. git ignores that file.
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { ccc } from '@ckb-ccc/core'
import * as S from '../shard/shard.mjs'
import { Live, toTx } from '../shard/live.mjs'

// a moment before leaving, for the connections to close
const stop = async why => { console.log(why); await new Promise(r => setTimeout(r, 100)); process.exit(0) }
process.on('uncaughtException', e => { console.error('Failed:', e.message); process.exitCode = 1 }) // the message alone
const [name = 'My first collection', to] = process.argv.slice(2), here = p => new URL(p, import.meta.url), KEY = here('testnet.key')
const cfg = JSON.parse(readFileSync(here('../shard/testnet-v3.json'), 'utf8')), client = new ccc.ClientPublicTestnet({ url: 'https://testnet.ckb.dev/' })

// 1. you: any CKB lock can be an organizer. Its hash is your name in the shard
if (!existsSync(KEY)) writeFileSync(KEY, ccc.hexFrom(crypto.getRandomValues(new Uint8Array(32))), { mode: 0o600 })
const signer = new ccc.SignerCkbPrivateKey(client, readFileSync(KEY, 'utf8').trim()), you = await signer.getRecommendedAddressObj(), me = S.bytes(you.script.hash())
if (await client.getBalanceSingle(you.script) < ccc.fixedPointFrom(100)) await stop(`Ask https://faucet.nervos.org for test CKB for this address, then run this again:\n${you}`)

// 2. the shard as it is now, rebuilt from the chain and checked against its root
const live = new Live(client, cfg.shard, cfg.deps), now = await live.load()

// 3. the collection. Its id comes from you and the salt, so the same name is the same collection
const terms = S.TERMS // only you issue, and you keep no power over the badges
const make = S.act.create(me, S.H(Buffer.from('example/' + name)), 100, terms, Buffer.from(JSON.stringify({ name, kind: 'badge' })))
const known = now.view.events.get(S.hex(make.event.id)), event = known ?? make.event, number = event.issued + 1
if (number > event.max) throw new Error('every badge of this collection is issued')

// 4. one badge. Its content is 32 bytes of your choice, here the hash of a text
const owner = to ? S.bytes((await ccc.Address.fromString(to, client)).script.hash()) : me
const issue = S.act.issue(event, [{ to: owner, content: S.H(Buffer.from(`${name}, number ${number}`)) }])

// 5. both actions in one transaction. You sign it and pay the fee; the owner of the badge pays nothing
const tx = toTx(await live.prepare(now, known ? issue : [make, issue]))
await tx.completeFeeBy(signer)
const signed = await signer.signTransaction(tx)
console.log(`${known ? 'Issue' : 'Create the collection and issue'} number ${number} of "${name}", fee ${ccc.fixedPointToString(await tx.getFee(client))} CKB`)
console.log(`A node ran both scripts and accepted it, in ${await client.estimateCycles(signed)} cycles`)
if (process.env.SEND !== '1') await stop('Nothing was sent. SEND=1 sends it.')
const hash = await client.sendTransaction(signed)
console.log(`Sent ${hash}, waiting for a block`)
await client.waitTransaction(hash, 1, 300000)

// 6. read it back from the chain
const b = (await live.load()).view.badge(event.id, number)
if (!b || S.hex(b.owner) !== S.hex(owner)) throw new Error('the badge is not there')
console.log(`Done. Collection ${S.hex(event.id)}, number ${number}, owner ${S.hex(b.owner)}`)
setTimeout(() => process.exit(0), 100)
