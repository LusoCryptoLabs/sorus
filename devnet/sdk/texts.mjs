// What the calls of this package share: how they refuse an input, and what each signed text is in SPEC.md.
import { ccc } from '@ckb-ccc/core'
import { p256 } from '@noble/curves/nist.js'
import * as S from '../shard/shard.mjs'
import { passkeyFields } from '../shard/live.mjs'
import { SorusError } from './errors.mjs'

const { act, hex, bytes } = S
export const one = x => (Array.isArray(x) ? x : [x])
export const no = (code, message, more) => { throw new SorusError(code, message, more) }
/** Refuses an option nobody reads, which would do something else than what was asked. */
export const only = (o, names) => { const odd = Object.keys(o).filter(k => !names.includes(k)); if (odd.length) no('input', `unknown option: ${odd.join(', ')}`) }
export const ckb = (x, what) => { if (!/^\d+(\.\d{1,8})?$/.test(String(x))) no('input', `${what} is an amount of CKB, as '200' or '0.5'`); return ccc.fixedPointFrom(String(x)) }
export const priceOf = x => { const p = ckb(x, 'price'); if (!p) no('input', 'a price is above zero'); return p }
/** The bytes of a collection's id, or a plain word when it is something else. */
export const idOf = id => { if (id instanceof Uint8Array ? id.length !== 32 : !/^0x[0-9a-fA-F]{64}$/.test(id)) no('input', 'a collection is named by its id, 0x and 64 hex digits: `collection` in what create(...).send() gives'); return bytes(id) }
export const numberOf = n => (Number.isInteger(n) && n > 0 && n <= 0xffffffff ? n : no('input', `a badge is named by its number, from 1: not ${typeof n === 'number' ? n : typeof n}`))
export const bytes32 = x => { let b; try { b = bytes(x) } catch { /* below */ } if (b?.length !== 32) no('input', 'a content is 32 bytes, the hash of what it stands for'); return b }

export const saleOf = q => S.fixed(bytes(ccc.Script.from(q.payTo).hash()), priceOf(q.price), q.only ? { only: bytes(q.only) } : {})
/** What a text of each kind is in SPEC.md: its action, its lines, and the action once signed. */
export function signing(q, b) {
  if (q.kind === 'give') return ['transfer', S.lines.transfer(bytes(q.to)), k => act.transfer(b, bytes(q.to), k)]
  if (q.kind === 'sell') { const s = saleOf(q); return ['list', S.lines.list(b, s), k => act.list(b, s, k)] }
  if (q.kind === 'unlist') return ['unlist', [], k => act.unlist(b, k)]
  if (q.kind === 'burn') return ['burn', [], k => act.burn(b, k)]
  if (q.kind === 'swap') return ['swap', S.lines.swap({ id: bytes(q.for.collection), number: q.for.number, seq: q.for.changes }), () => no('input', 'a swap is sent with swap()')]
  no('input', 'a text is to give, sell, unlist, burn or swap')
}
/** The requests and who signed them, as two lists of one length. */
export function pairs(request, signed, most, word) {
  const list = one(request), by = one(signed); if (!list.length || list.length > most || list.length !== by.length || !list.every((q, i) => q?.collection && by[i])) no('input', word)
  return list.map((q, i) => ({ q, by: by[i] }))
}
/** Who signed, and the bytes the scripts read. */
export function auth({ q, by }) {
  try { return by.message ? passkeyFields(by, q.until, p256) : keyFields(by, q.until) } catch (e) { no('input', `what was signed for badge ${q.number} cannot be read: ${e.message}`, { cause: e }) }
}
function keyFields({ publicKey, signature }, until) {
  const pub = bytes(ccc.hexFrom(publicKey)), sig = bytes(signature); if (pub.length !== 33 || sig.length !== 65) no('input', 'a CKB key signs with 65 bytes')
  const h = bytes(ccc.hashCkb(pub)).slice(0, 20); return { owner: S.keyOwner(h, 0), fields: S.signed(0, until, ccc.bytesConcat(h, sig)) }
}
/** Two texts of one swap: each for the badge of the other, as both are now. */
export function facing([x, y]) {
  const of = (q, r) => r.collection === q.for.collection && r.number === q.for.number && r.changes === q.for.changes
  if (!of(x, y) || !of(y, x)) no('input', 'the two texts are not for the badge of each other')
}
