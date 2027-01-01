// The testnet form names its scripts by type id, so they can be replaced in place. An app that is already
// running has to go on. On a throwaway local node, with NEXT the folder of the scripts that take over.
//   offckb node   (in another shell)      [NEXT=...] node --test sdk/replaced.test.mjs
import test, { after } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { ccc } from '@ckb-ccc/core'
import { local, here } from '../shard/local.mjs'
import * as S from '../shard/shard.mjs'
import testnet from '../shard/testnet-v3.json' with { type: 'json' }
import { Gatherer, Sorus } from './index.mjs'

const TYPE_ID = testnet.deps[0].type.codeHash, NAMES = ['badge-shard', 'badge-guard'], FIRST = process.env.FIRST ?? '../../bin/upgradable', NEXT = process.env.NEXT ?? FIRST
const { client, people: [payer, org, ana, joao], deps: [, , ...auths] } = await local(), at = async s => (await s.getRecommendedAddressObj()).toString(), lock = (await payer.getRecommendedAddressObj()).script
const read = (dir, n) => readFileSync(/^(\/|[A-Za-z]:)/.test(dir) ? `${dir}/${n}` : here(`${dir}/${n}`)), plain = ({ codeHash, hashType, args }) => ({ codeHash, hashType, args })
const send = async tx => { await tx.completeFeeBy(payer, 1000n); const h = await payer.sendTransaction(tx); await client.waitTransaction(h, 0, 120000); return h }
async function publish(n) {
  const tx = ccc.Transaction.from({ outputs: [{ lock, type: { codeHash: TYPE_ID, hashType: 'type', args: '0x' + '00'.repeat(32) } }], outputsData: [read(FIRST, n)] })
  await tx.completeInputsByCapacity(payer); tx.outputs[0].type.args = ccc.hashTypeId(tx.inputs[0], 0); const type = plain(tx.outputs[0].type), hash = tx.outputs[0].type.hash()
  return { hash, dep: { outPoint: { txHash: await send(tx), index: 0 }, depType: 'code', type } }
}
async function replace({ dep }, dir, n) { const c = await client.findSingletonCellByType(dep.type, true), tx = ccc.Transaction.from({ inputs: [c], outputs: [{ lock, type: dep.type }], outputsData: [read(dir, n)] }); await tx.completeInputsByCapacity(payer); return send(tx) }

const code = await publish(NAMES[0]), guard = await publish(NAMES[1]), deps = [code.dep, guard.dep, ...auths], tx = ccc.Transaction.from({ outputs: [{ lock: { codeHash: guard.hash, hashType: 'type', args: '0x' }, type: { codeHash: code.hash, hashType: 'type', args: '0x' + '00'.repeat(64) } }], outputsData: [S.cellData(S.ZERO, 0)] })
await tx.completeInputsAtLeastOne(payer); await tx.completeInputsByCapacity(payer); tx.outputs[0].type.args = ccc.hashTypeId(tx.inputs[0], 0) + guard.hash.slice(2); tx.addCellDeps(code.dep, guard.dep)
const shard = plain(tx.outputs[0].type); await send(tx)
const sorus = new Sorus({ client, shard, deps }), fixed = new Sorus({ client, shard, deps: deps.map(({ type, ...d }) => d) }); let id, g; after(() => g?.stop())

test('the testnet cells are named by the type ids in its file', () => {
  for (const [i, k] of ['type', 'guard'].entries()) { assert.equal(ccc.Script.from(testnet.deps[i].type).hash(), testnet[k].codeHash); assert.equal(testnet.deps[i].type.args, testnet[k].typeId) }
  assert.deepEqual(Sorus.testnet().deps, testnet.deps)
})
test('an app that is running goes on when the scripts are replaced', async () => {
  id = (await sorus.create(org, { name: 'Before', max: 9, issue: await at(ana) }).send()).collection; await fixed.issue(org, id, await at(ana)).send()
  g = await new Gatherer(sorus, joao).start(); g.onEvent = () => {}; const open = (await sorus.create(joao, { name: 'Door', max: 5 }).send()).collection; assert.equal((await (await g.issue(open, await at(ana))).finished).state, 'done')
  await replace(code, NEXT, NAMES[0]); await replace(guard, NEXT, NAMES[1]); for (const d of deps.slice(0, 2)) assert.equal(await client.getCellLiveNoCache(d.outPoint, false), undefined)
  await assert.rejects(fixed.give(ana, id, 1, await at(joao)).send(), { code: 'outdated' }) // without the type of the cell
  await sorus.give(ana, id, 1, await at(joao)).send(); assert.equal((await sorus.badge(id, 1)).owner, await sorus.owner(await at(joao)))
  assert.equal((await (await g.issue(open, await at(org))).finished).state, 'done'); assert.equal((await sorus.collection(open)).issued, 2)
  await assert.rejects(sorus.issue(ana, id, await at(ana)).build(), { code: 'not-allowed' }); const { shard: own } = await sorus.createShard(org); assert.equal(own.codeHash, shard.codeHash)
})
test('and back', async () => {
  await replace(code, FIRST, NAMES[0]); await replace(guard, FIRST, NAMES[1])
  await sorus.give(joao, id, 1, await at(ana)).send(); assert.equal((await sorus.badge(id, 1)).owner, await sorus.owner(await at(ana)))
})
test('scripts that are nowhere are told as such', async () => {
  const lost = new Sorus({ client, shard, deps: deps.map(d => (d.type ? { ...d, type: { ...d.type, args: '0x' + '11'.repeat(32) } } : d)) }); await assert.rejects(lost.give(ana, id, 1, await at(joao)).build(), { code: 'outdated' })
})
