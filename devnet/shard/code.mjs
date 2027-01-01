// The cells that hold the scripts. One named by type id can be replaced, and its cell is another from then
// on: a dep that carries that `type` is looked up, and one without it is used as it is.
export const codeDeps = (client, deps) => Promise.all(deps.map(async d => {
  if (!d.type) return d
  for await (const c of client.findCellsOnChain({ script: d.type, scriptType: 'type', scriptSearchMode: 'exact', withData: false }, 'desc', 1)) return { outPoint: { txHash: c.outPoint.txHash, index: Number(c.outPoint.index) }, depType: d.depType }
  throw new Error('script not found')
}))
