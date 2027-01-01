// Errors an app can tell apart by `code`, and what the scripts' numbers mean (SPEC.md, section 14).
const SAYS = {
  17: 'the wallet that acts is missing, or its lock cannot act', 18: 'the inputs belong to more than one wallet',
  21: 'the badge is not as the action says it was: somebody changed it, or the signer does not own it',
  24: 'the collection has no numbers left', 25: 'from 1 to 32 actions fit in a transaction', 27: 'a payment is missing or short',
  32: 'the terms of the collection are not valid', 37: 'the signature is not of this text by this owner',
  38: 'two actions on one badge do not follow each other', 41: 'the toll is not paid', 43: 'the passkey signed another text',
  44: 'the signed text is past its time', 45: 'this badge does not change hands', 47: 'this sale is for another buyer',
  58: 'only the organizer can do this', 59: 'the organizer did not keep this power over the badge',
}
/** `code` is one of: input, funds, not-found, not-live, not-owner, not-allowed, not-for-sale, bound, price, exists, full,
 *  toll, busy, pending (with `hash`), script (with `script`, the number), signer, outdated, node. */
export class SorusError extends Error {
  constructor(code, message, { cause, ...more } = {}) { super(message, { cause }); Object.assign(this, { name: 'SorusError', code, ...more }) }
}
/** What a node says when somebody used the shard's cell first. */
export const LOST = /lost its place|not in a block yet|\bDead\b|Unknown\(OutPoint|RBF|Immature/i
/** What a connection says when it falls. */
export const NET = /fetch|network|load failed|timed? ?out|abort|ECONN|ENOTFOUND|EAI_AGAIN|socket|terminated|not valid JSON|Unexpected (token|end)/i
/** A failure to sign, told apart from what a node says: the person closed the wallet, or said no. */
export const unsigned = (e, x = explain(e)) => (x.code === 'node' && !NET.test(x.message) && !/Client request error|PoolRejected|Transaction\w*(Failed|Error)/i.test(x.message) ? new SorusError('signer', `the wallet did not sign: ${x.message}`, { cause: e }) : x)
export function explain(e, deps = []) {
  if (e instanceof SorusError) return e
  const m = String(e?.message ?? e), n = /error code (-?\d+)/.exec(m)?.[1]
  if (/TransactionFailedToResolve|Unknown\(OutPoint|\bDead\b/.test(m) && deps.some(d => { const h = !d.type && d.outPoint?.txHash?.slice(2); return h && m.includes(h) }))
    return new SorusError('outdated', 'the scripts this version of sorus knows are no longer on this chain: update the package', { cause: e })
  if (m === 'script not found') return new SorusError('outdated', 'the scripts of this shard are no longer on the chain this client reads', { cause: e })
  if (n) return new SorusError('script', `the scripts refused it, error code ${n} ${SAYS[n] ? `(${SAYS[n]})` : 'of SPEC.md, section 14'}`, { cause: e, script: Number(n) })
  if (m === 'shard not found') return new SorusError('not-found', 'this shard is not on the chain this client reads', { cause: e })
  if (/Insufficient CKB/i.test(m)) return new SorusError('funds', `not enough CKB. A wallet that acts keeps a cell of at least 61 CKB for its change. ${m}`, { cause: e })
  return new SorusError('node', m, { cause: e })
}
