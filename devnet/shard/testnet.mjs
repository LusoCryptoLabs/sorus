// Testnet only (faucet CKB): publishes the scripts in the upgradable form, each code cell
// under a type id, and creates one shard. Sends nothing without SEND=1. Each step is saved in
// testnet-v3.json, so a second run goes on from where the first one stopped.
//   node shard/testnet.mjs            what it would send, and whether the key can pay for it
//   SEND=1 node shard/testnet.mjs
import { readFileSync, writeFileSync, existsSync } from 'node:fs'
import { ccc } from '@ckb-ccc/core'
import * as S from './shard.mjs'

const { hex, ZERO } = S, SEND = process.env.SEND === '1', here = p => new URL(p, import.meta.url), STATE = here('./testnet-v3.json')
// the bytes the suite and ckb-adversary ran on
const BINS = {
  type: ['../../bin/upgradable/badge-shard', 'e42d6fe07be3a230b4c617a43b12033b290326c884711df558b1f4e8a71ae726'],
  guard: ['../../bin/upgradable/badge-guard', 'a9e31273637591376c6e3b1f636f2032fe6366f40981cab12cbfcf9335b15397'],
}
const TYPE_ID = '0x00000000000000000000000000000000000000000000000000545950455f4944', EMPTY = '0x' + '00'.repeat(32)
// ckb-auth and auth_libecc, already on testnet; their bytes are checked below
const AUTHS = [['0x12c569a258dd9c5bd99f632bb8314b1263b90921ba31496467580d6b79dd14a7', 0], ['0x98df7ead4a08964a086d07fe04ee93a2fb91670616e1b42ae9f405db358d3586', 1]].map(([txHash, index]) => ({ outPoint: { txHash, index }, depType: 'code' }))
const client = new ccc.ClientPublicTestnet({ url: 'https://testnet.ckb.dev/' })
if (client.addressPrefix !== 'ckt') throw new Error('testnet only')
const payer = new ccc.SignerCkbPrivateKey(client, readFileSync(process.env.KEYS + '/pulse-badge-testnet.key', 'utf8').trim())
const lock = (await payer.getRecommendedAddressObj()).script
const st = existsSync(STATE) ? JSON.parse(readFileSync(STATE, 'utf8')) : { network: 'testnet', version: 3, upgradable: true }
const save = () => writeFileSync(STATE, JSON.stringify(st, null, 1) + '\n')

const bins = {}
for (const [k, [p, sum]] of Object.entries(BINS)) {
  bins[k] = readFileSync(here(p))
  const got = Buffer.from(await crypto.subtle.digest('SHA-256', bins[k])).toString('hex')
  if (got !== sum) throw new Error(`${k}: not the tested bytes (${got})`)
}
for (const [i, want] of ['0x24cbc0576afd0bb1e73871363d4724d5a09f428c16090a0f2cb71de6a4221372', '0x6f3863542799acc1aa858f51ceaa9019e916adc4920f6658d01fce29ce854454'].entries()) {
  const c = await client.getCellLive(AUTHS[i].outPoint, true)
  if (!c || ccc.hashCkb(c.outputData) !== want) throw new Error('signature check ' + i + ' is not live with the expected bytes')
}
let free = 0n
for await (const c of payer.findCells({ scriptLenRange: [0, 1], outputDataLenRange: [0, 1] })) free += c.cellOutput.capacity
const need = (st.type ? 0 : bins.type.length + 126) + (st.guard ? 0 : bins.guard.length + 126) + (st.createTx ? 0 : 172) + 62
console.log(`free ${ccc.fixedPointToString(free)} CKB, needed about ${need} CKB`)
if (!SEND) { console.log('dry run: nothing sent'); process.exit(0) }
if (free < ccc.fixedPointFrom(need)) throw new Error('not enough test CKB')

async function deploy(name) {
  if (st[name]) return st[name]
  const tx = ccc.Transaction.from({ outputs: [{ lock, type: { codeHash: TYPE_ID, hashType: 'type', args: EMPTY } }], outputsData: [bins[name]] })
  await tx.completeInputsByCapacity(payer)
  tx.outputs[0].type = ccc.Script.from({ codeHash: TYPE_ID, hashType: 'type', args: ccc.hashTypeId(tx.inputs[0], 0) })
  await tx.completeFeeBy(payer)
  const txHash = await payer.sendTransaction(tx)
  st[name] = { txHash, typeId: tx.outputs[0].type.args, codeHash: tx.outputs[0].type.hash(), dataHash: ccc.hashCkb(bins[name]), cellCKB: ccc.fixedPointToString(tx.outputs[0].capacity) }
  save(); console.log(name, txHash); await client.waitTransaction(txHash, 1, 600000)
  return st[name]
}
const type = await deploy('type'), guard = await deploy('guard'), dep = c => ({ outPoint: { txHash: c.txHash, index: 0 }, depType: 'code' })
st.deps = [dep(type), dep(guard), ...AUTHS]; save()
if (!st.createTx) {
  const args = id => hex(ccc.bytesConcat(id, guard.codeHash))
  const tx = ccc.Transaction.from({ outputs: [{ lock: { codeHash: guard.codeHash, hashType: 'type', args: '0x' }, type: { codeHash: type.codeHash, hashType: 'type', args: args(EMPTY) } }], outputsData: [S.cellData(ZERO, 0)] })
  await tx.completeInputsByCapacity(payer)
  const shard = { codeHash: type.codeHash, hashType: 'type', args: args(ccc.hashTypeId(tx.inputs[0], 0)) }
  tx.outputs[0].type = ccc.Script.from(shard)
  tx.addCellDeps(dep(type), dep(guard)); await tx.completeFeeBy(payer)
  st.createTx = await payer.sendTransaction(tx); st.shard = shard; st.shardCellCKB = ccc.fixedPointToString(tx.outputs[0].capacity); save()
  console.log('shard', st.createTx); await client.waitTransaction(st.createTx, 1, 600000)
}
console.log(JSON.stringify(st, null, 1))
process.exit(0)
