// A throwaway local node (offckb) for the trials of the shard: accounts, scripts and new shards.
import { readFileSync } from 'node:fs'
import { execSync } from 'node:child_process'
import { ccc } from '@ckb-ccc/core'
import { cccA } from '@ckb-ccc/core/advanced'
import * as S from './shard.mjs'

const { bytes, ZERO } = S
export const URL_ = 'http://127.0.0.1:8114', here = p => new URL(p, import.meta.url)
export async function local() {
  const rpc = async (method, params = []) => (await (await fetch(URL_, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ id: 1, jsonrpc: '2.0', method, params }) })).json()).result
  const chain = (await rpc('get_blockchain_info')).chain; if (!/dev|offckb/.test(chain)) throw new Error('not a local dev chain: ' + chain)
  execSync('offckb system-scripts --export-style ccc -o sys-devnet.json', { cwd: here('..') }); const j = JSON.parse(readFileSync(here('../sys-devnet.json'), 'utf8')), dev = j.devnet ?? j
  const client = new ccc.ClientPublicTestnet({ url: URL_, scripts: { ...cccA.TESTNET_SCRIPTS, Secp256k1Blake160: dev.secp256k1_blake160_sighash_all.script } })
  const people = [...execSync('offckb accounts', { encoding: 'utf8' }).matchAll(/privkey: (0x[0-9a-f]{64})/g)].map(m => new ccc.SignerCkbPrivateKey(client, m[1])), payer = people[0], lockOf = async s => (await s.getRecommendedAddressObj()).script
  const send = async (s, tx) => { await tx.completeInputsByCapacity(s); await tx.completeFeeBy(s, 1000n); const h = await s.sendTransaction(tx); await client.waitTransaction(h, 0, 120000); return h }
  const deploy = async p => { const bin = readFileSync(here(p)), h = await send(payer, ccc.Transaction.from({ outputs: [{ lock: await lockOf(payer) }], outputsData: [bin] })); return { dep: { outPoint: { txHash: h, index: 0 }, depType: 'code' }, codeHash: ccc.hashCkb(bin) } }
  const code = await deploy('../../bin/final/badge-shard'), guard = await deploy('../../bin/final/badge-guard'), rest = [await deploy('../../contracts/tests/deps/ckb-auth.bin'), await deploy('../../contracts/tests/deps/auth_libecc.bin')]
  const deps = [code, guard, ...rest].map(d => d.dep), lock = ccc.Script.from({ codeHash: guard.codeHash, hashType: 'data2', args: '0x' })
  const shard = async () => { const tx = ccc.Transaction.from({ outputs: [{ lock, type: { codeHash: code.codeHash, hashType: 'data2', args: '0x' + '00'.repeat(64) } }], outputsData: [S.cellData(ZERO, 0)] }); await tx.completeInputsAtLeastOne(payer); await tx.completeInputsByCapacity(payer); tx.outputs[0].type.args = ccc.hashTypeId(tx.inputs[0], 0) + guard.codeHash.slice(2); tx.addCellDeps(...deps); await send(payer, tx); return tx.outputs[0].type }
  return { client, rpc, people, deps, shard, idOf: async s => bytes((await lockOf(s)).hash()), tip: async () => Number(await client.getTip()) }
}
