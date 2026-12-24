// What an app does with a reader's answer: rebuild every value in it and climb to the root, which it
// reads from the live cell on a node of its own. A reader can keep something back; it cannot make a
// sticker up, change one, or name another owner. So an app asks more than one, or reads the chain.
import * as S from '../shard/shard.mjs'
import { fork } from '../shard/smt.mjs'
import { bit, hashOf, merge, parent } from '../app/prove.mjs'

const { bytes, hex, same } = S, order = (a, b) => { for (let i = 31; i >= 0; i--) if (a[i] !== b[i]) return a[i] - b[i]; return 0 }

/** The root a proof of several keys leads to. A sibling no tree has at its height is refused (SPEC.md, section 3). */
export function rootOf(proof, leaves) {
  const ls = [...leaves].sort((a, b) => order(a[0], b[0])), stack = []; let p = 0, next = 0
  const no = () => { throw new Error('bad proof') }, take = n => { if (p + n > proof.length) no(); p += n; return proof.slice(p - n, p) }
  const up = other => { const n = stack.at(-1); if (!n || n.height > 255) no(); const key = parent(n.key, n.height); n.v = bit(n.key, n.height) ? merge(n.height, key, other, n.v) : merge(n.height, key, n.v, other); n.key = key; n.height++ }
  for (let i = 1; i < ls.length; i++) if (fork(ls[i - 1][0], ls[i][0]) < 0) no()
  while (p < proof.length) {
    const op = take(1)[0]
    if (op === 0x4c) { const l = ls[next++]; if (!l) no(); stack.push({ height: 0, key: l[0], v: { h: l[1] } }) }
    else if (op === 0x50) up({ h: take(32) })
    else if (op === 0x51) { const at = stack.at(-1)?.height ?? 0, zeros = take(1)[0], base = take(32), bits = take(32); if (!zeros || zeros > at) no(); for (let i = 0; i < 256; i++) if (bit(bits, i) && (i >= at || i < at - zeros)) no(); up({ zeros, base, bits }) }
    else if (op === 0x4f) for (let n = take(1)[0] || 256; n > 0; n--) up({ h: new Uint8Array(32) })
    else if (op === 0x48) { const r = stack.pop(), l = stack.pop(); if (!l || !r || l.height !== r.height || l.height > 255 || bit(l.key, l.height) || !bit(r.key, r.height)) no(); const key = parent(l.key, l.height); if (order(key, parent(r.key, r.height))) no(); stack.push({ height: l.height + 1, key, v: merge(l.height, key, l.v, r.v) }) }
    else no()
  }
  if (next !== ls.length || stack.length !== 1 || stack[0].height !== 256) no()
  return hashOf(stack[0].v)
}

const saleOf = s => s && { ...s, payTo: bytes(s.payTo), only: bytes(s.only), currency: bytes(s.currency), start: BigInt(s.start), end: BigInt(s.end) }
function stickerValue(b) {
  if (b.state === 'burned') return S.BURNED; if (b.state === 'revoked') return S.REVOKED
  const x = { owner: bytes(b.owner), content: bytes(b.content), seq: b.seq, rules: b.rules, sale: saleOf(b.sale) }
  return b.state === 'exported' ? S.exportedBadge(bytes(b.gone), x) : b.state === 'live' ? S.badgeValue(x) : null
}
function collectionValue(e) {
  const t = e.terms, x = { organizer: bytes(e.organizer), issuer: bytes(e.issuer), from: bytes(e.from), max: e.max, issued: e.issued, meta: bytes(e.meta), terms: { ...t, price: BigInt(t.price), currency: bytes(t.currency), dnaRoot: bytes(t.dnaRoot) } }
  return e.gone && !same(e.gone, S.ZERO) ? S.exportedEvent(bytes(e.gone), x) : S.eventValue(x)
}
/** Returns the answer when every sticker and collection in it is under `root`, or an error. */
export function check(answer, root) {
  const leaves = [...answer.stickers.map(b => [S.badgeKey(bytes(b.id), b.number), stickerValue(b)]), ...answer.collections.map(e => [S.eventKey(bytes(e.id)), collectionValue(e)])]
  if (leaves.length && hex(rootOf(bytes(answer.proof), leaves)) !== hex(root)) throw new Error('the answer is not what the chain holds')
  for (const e of answer.collections) if (e.data && !same(S.H(bytes(e.data)), e.meta)) throw new Error('the text of a collection is not the one on chain')
  if (answer.owner) for (const b of answer.stickers) if (!same(b.owner, answer.owner) || b.state !== 'live') throw new Error('a sticker of somebody else')
  return answer
}

/** The stickers of `owner` from several readers: whatever any of them proves. `live` gives the root of
 *  the live cell, read from the app's own node. One that is behind, or wrong, is told apart in `readers`. */
export async function ask(urls, owner, live, get = u => fetch(u, { signal: AbortSignal.timeout(8000) }).then(r => { if (!r.ok) throw new Error('answered ' + r.status); return r.json() })) {
  const root = await live(), stickers = new Map(), collections = new Map()
  const readers = await Promise.all(urls.map(async url => {
    try {
      for (let after = 0; after !== null;) {
        const a = await get(`${url}/v1/owner/${owner}?after=${after}`); if (!same(a.at.root, root)) return { url, ok: false, why: 'at another moment' }
        if (a.owner !== owner) throw new Error('another owner'); check(a, root)
        for (const b of a.stickers) stickers.set(b.id + ':' + b.number, b); for (const e of a.collections) collections.set(e.id, e)
        if (a.next !== null && !(a.next > after)) throw new Error('pages that do not end'); after = a.next
      }
      return { url, ok: true }
    } catch (e) { return { url, ok: false, why: e.message } }
  }))
  if (!readers.some(r => r.ok)) throw Object.assign(new Error('no reader could be used'), { readers })
  return { root, stickers: [...stickers.values()], collections: [...collections.values()], readers }
}
