// Testnet only (faucet CKB): replaces the two scripts of testnet-v3.json in place, in one transaction. Their
// type ids, and with them every shard and badge, stay as they are; the cells are new ones. Sends nothing without SEND=1.
//   KEYS=... node shard/testnet-replace.mjs                 what it would send, signed and given to a node to judge
//   KEYS=... SEND=1 node shard/testnet-replace.mjs          sends it and writes the new cells in testnet-v3.json
//   BIN=<folder> ...                                        other bytes, to go back: bin/upgradable of an older commit
import { readFileSync, writeFileSync } from 'node:fs'
import { ccc } from '@ckb-ccc/core'
import { JsonRpcTransformers } from '@ckb-ccc/core/advancedBarrel'

const here = p => new URL(p, import.meta.url), STATE = here('./testnet-v3.json'), st = JSON.parse(readFileSync(STATE, 'utf8')), SEND = process.env.SEND === '1', NAMES = { type: 'badge-shard', guard: 'badge-guard' }
const sums = new Map(readFileSync(here('../../checksums.txt'), 'utf8').trim().split(/\r?\n/).map(l => l.split(/\s+/).reverse())), ckb = ccc.fixedPointToString, die = m => { console.error('STOP: ' + m); process.exit(1) }
const client = new ccc.ClientPublicTestnet({ url: 'https://testnet.ckb.dev/' }), payer = new ccc.SignerCkbPrivateKey(client, readFileSync(process.env.KEYS + '/pulse-badge-testnet.key', 'utf8').trim()), lock = (await payer.getRecommendedAddressObj()).script
if ((await client.requestor.request('get_blockchain_info', [])).chain !== 'ckb_testnet') die('not testnet')

const now = []
for (const [i, k] of ['type', 'guard'].entries()) {
  const bin = readFileSync(process.env.BIN ? `${process.env.BIN}/${NAMES[k]}` : here(`../../bin/upgradable/${NAMES[k]}`)), sum = Buffer.from(await crypto.subtle.digest('SHA-256', bin)).toString('hex')
  if (!process.env.BIN && sum !== sums.get(`bin/upgradable/${NAMES[k]}`)) die(`${NAMES[k]}: not the bytes of checksums.txt`)
  const cells = []; for await (const c of client.findCellsOnChain({ script: st.deps[i].type, scriptType: 'type', scriptSearchMode: 'exact', withData: true })) cells.push(c)
  const [cell] = cells; if (cells.length !== 1 || cell.cellOutput.type.hash() !== st[k].codeHash || !cell.cellOutput.lock.eq(lock)) die(`${NAMES[k]}: not one cell of ours with the type id of the file`)
  if (ccc.hashCkb(cell.outputData) !== st[k].dataHash) die(`${NAMES[k]}: the live bytes are not the recorded ones`)
  if (ccc.hashCkb(bin) === st[k].dataHash) die(`${NAMES[k]}: these bytes are there already`)
  now.push({ k, bin, cell }); console.log(`${NAMES[k]}: ${(cell.outputData.length - 2) / 2} bytes, ${ckb(cell.cellOutput.capacity)} CKB, to ${bin.length} bytes (${ccc.hashCkb(bin)})`)
}
const tx = ccc.Transaction.from({ inputs: now.map(n => n.cell), outputs: now.map(n => ({ lock, type: n.cell.cellOutput.type })), outputsData: now.map(n => n.bin) })
await tx.completeInputsByCapacity(payer); await tx.completeFeeBy(payer, 1000n); const signed = await payer.signTransaction(tx)
const held = (a, f) => a.reduce((s, x) => s + f(x), 0n), before = held(now, n => n.cell.cellOutput.capacity), after = held(signed.outputs.slice(0, 2), o => o.capacity)
console.log(`locked: ${ckb(before)} to ${ckb(after)} CKB, fee ${ckb(await signed.getFee(client))} CKB`)
const said = await client.requestor.request('test_tx_pool_accept', [JsonRpcTransformers.transactionFrom(signed), 'passthrough']); console.log(`a node accepts it, ${Number(said.cycles)} cycles`)
if (!SEND) { console.log('dry run: nothing sent'); process.exit(0) }
const hash = await client.sendTransaction(signed); console.log('sent', hash); await client.waitTransaction(hash, 1, 900000)
for (const [i, { k, bin }] of now.entries()) {
  const c = await client.getCellLiveNoCache({ txHash: hash, index: i }, true); if (!c || ccc.hashCkb(c.outputData) !== ccc.hashCkb(bin) || c.cellOutput.type.hash() !== st[k].codeHash) die(`${NAMES[k]}: what is on chain is not what was sent`)
  Object.assign(st[k], { txHash: hash, index: i, dataHash: ccc.hashCkb(bin), cellCKB: ckb(c.cellOutput.capacity) }); st.deps[i].outPoint = { txHash: hash, index: i }
}
writeFileSync(STATE, JSON.stringify(st, null, 1) + '\n'); console.log('in a block, read back, and written in testnet-v3.json'); process.exit(0)
