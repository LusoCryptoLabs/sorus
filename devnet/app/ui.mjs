// What the pages share: the address of a badge, its sticker in a list, and small helpers.
import { art, WORLDS, worldOf } from './art.mjs'
export { art, WORLDS, worldOf }

export const $ = id => document.getElementById(id)
export const esc = s => String(s).replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`)
export const nf = n => Number(n).toLocaleString('en'), ckb = v => nf(Number(BigInt(v)) / 1e8), short = h => h.slice(0, 8) + '…' + h.slice(-4)
export const explorer = tx => 'https://testnet.explorer.nervos.org/transaction/' + tx
export async function api(path, body) {
  // the bots wait for their turn at the album, so they get longer
  const o = { signal: AbortSignal.timeout(/bot|relay/.test(path) ? 150000 : 45000) }; if (body) Object.assign(o, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
  let r, j; try { r = await fetch(path, o); j = await r.json() } catch (e) { throw new Error(`our site did not answer${r ? ` (${r.status})` : ''}`) }
  if (!r.ok) throw new Error(j.error || r.status); return j
}
/** Marks a line as waiting: a turning ring, and the seconds after the first three. Returns how to stop. */
export function wait(e) { const t0 = Date.now(), f = () => { const s = Math.floor((Date.now() - t0) / 1000); e.dataset.wait = s < 3 ? '' : ` ${s} s` }; f(); const t = setInterval(f, 500); return () => { clearInterval(t); delete e.dataset.wait } }
/** What the server already read and wrote into the page, once. Nothing when it could not. */
export function given(name) { const e = $('given-' + name); if (!e) return null; e.remove(); return JSON.parse(e.textContent) }
/** The page of a badge: /b/<event>/<number>, and /b/example for the one that is on no chain. */
export const pageOf = (slug, number) => `/b/${slug}/${number}`
/** What this page's address names, for /api/badge. */
export function here() { const p = location.pathname.split('/'); return p[2] === 'example' ? { base: '/b/example', query: 'sample=1' } : p[2] === 'picture' ? { base: '/b/picture', query: 'sample=picture' } : { base: `/b/${p[2]}/${p[3]}`, query: `ref=${encodeURIComponent(p[2])}&n=${encodeURIComponent(p[3])}` } }

/** A badge in a list: the card, a line about it, and buttons. */
/** What the organizer may still do to a badge: said before anyone takes or buys one. */
export function powers(rules) { const p = [['revocable', 'end it'], ['recoverable', 'give it to someone else'], ['mutable', 'change its content']].filter(([k]) => rules[k]).map(x => x[1]); return p.length ? `<br>the organizer can ${p.join(', ')}` : '' }
const TURN = [-2.2, 1.4, -.8, 2, -1.5, .7]
/** One sticker, a little crooked, as a hand sticks it. Links to its proof. */
export const sticker = (b, ev) => `<a class="stk${b.content ? '' : ' out'}" style="--t:${TURN[b.number % 6]}deg" href="${pageOf(ev.slug, b.number)}" aria-label="${esc(ev.name)} no. ${b.number}: see the proof">${art({ ...b, name: ev.name })}${b.content ? '' : `<i>${b.burned ? 'Burned' : b.revoked ? 'Revoked' : 'Moved'}</i>`}</a>`
/** An empty place of the album, with its number. */
export const slot = n => `<div class="slot"><b>${nf(n)}</b><span>not issued</span></div>`
/** A sticker in a list: the picture, a line about it, and buttons. */
export const tile = (b, ev, line, buttons = '') => `<div class="badge">${sticker(b, ev)}<div><b>${esc(ev.name)} no. ${b.number}</b><small>${line}</small></div>${buttons ? `<div class="row">${buttons}</div>` : ''}</div>`
/** The colours of a collection, for a style attribute. */
export const paint = name => { const w = WORLDS[worldOf(name)]; return `--page:${w.page};--on:${w.ink};--pop:${w.pop}` }
export const plural = (n, one, many) => `${nf(n)} ${n === 1 ? one : many}`
/** What a collection is, in one line. */
export const rulesOf = e => [e.open ? (BigInt(e.price) ? `Anyone mints the next one for ${ckb(e.price)} CKB` : 'Anyone mints the next one, for free') : 'Only the organizer issues', e.bound && 'They cannot change owner', e.royalty && `${nf(e.royalty / 100)}% of each sale goes to the creator`].filter(Boolean)
