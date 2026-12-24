// The parts of a page that depend on the chain, as text. The server writes them into the page it sends,
// so a page comes with its content; the browser makes the same ones when the server could not.
import { unhex } from './prove.mjs'
import { art, ckb, esc, nf, pageOf, paint, plural, powers, rulesOf, short, slot, sticker, tile, WORLDS, worldOf } from './ui.mjs'

// ---- the entrance ----
export function doors(s) {
  const live = s.badges.filter(b => b.content)
  return s.events.map(e => {
    const few = live.filter(b => b.id === e.id).slice(-3), sale = live.filter(b => b.id === e.id && b.listing).length
    return `<section class="band col" style="${paint(e.name)}"><div><h2>${esc(e.name)}</h2><p>${nf(e.issued)} of ${nf(e.max)} issued. ${rulesOf(e).join('. ')}.${sale ? ` ${plural(sale, 'sticker', 'stickers')} for sale.` : ''}</p><a class="go" href="/c/${e.slug}">See the collection</a></div><div class="fan">${few.map(b => sticker(b, e)).join('')}${Array.from({ length: Math.max(0, Math.min(3 - few.length, e.max - e.issued)) }, (_, i) => slot(e.issued + 1 + i)).join('')}</div></section>`
  }).join('')
}
/** What the cell holds and locks, next to one cell for each sticker. */
export function weigh(s) {
  const n = s.badges.filter(b => b.content).length, held = Number(BigInt(s.capacity)) / 1e8, row = (cls, t, c, k) => `<div><p><span>${t}</span><b>${c} CKB</b></p><div class="cells${cls}">${'<i style="width:44px"></i>'.repeat(k)}</div></div>`
  return row(' us', `Here, ${plural(n, 'sticker', 'stickers')} in one cell`, nf(held), 1) + row('', `As Spore DOBs, ${plural(n, 'cell', 'cells')}`, `about ${nf(Math.round(n * 232 / 100) * 100)}`, Math.min(n, 60))
}
export const keyBytes = s => s.keys[0].slice(2).match(/../g).map((x, i) => `<i${i % 7 === 3 ? ` style="background:${['#ffd21f', '#ff7a1f', '#ff9fc6', '#5fc8f2'][i % 4]};color:#14110f"` : ''}>${x}</i>`).join('')
/** The sticker the entrance offers to prove. */
export function starOf(s) {
  const ev = Object.fromEntries(s.events.map(e => [e.id, e])), live = s.badges.filter(b => b.content), b = live.filter(b => ev[b.id].kind === 'year').pop() ?? live.filter(b => !b.listing).pop() ?? live[0]
  return b ? pageOf(ev[b.id].slug, b.number) : '/b/example'
}

// ---- a collection: every place of it, issued or not ----
export function collection(s, e) {
  const all = s.badges.filter(b => b.id === e.id && !b.exportedTo).sort((a, b) => a.number - b.number), left = e.max - e.issued
  const line = b => (b.burned ? 'Burned by its owner' : b.revoked ? 'Revoked by the organizer' : `${b.listing ? `<b>For sale at ${ckb(b.listing.price)} CKB</b><br>` : ''}owned by ${esc(b.ownerName || short(b.owner))}`)
  // every issued place, and the next empty ones up to a full row or the end
  const empty = Math.min(left, all.length < 6 ? 12 - all.length : 6)
  return `<div style="${paint(e.name)}"><section class="band chead"><div><h1>${esc(e.name)}</h1><ul>${rulesOf(e).map(t => `<li>${esc(t)}</li>`).join('')}</ul>${e.open || s.badges.some(b => b.id === e.id && b.listing) ? `<div class="row"><a class="btn" href="/mine#${e.open ? 'open' : 'sale'}">${e.open ? 'Mint the next one' : 'Buy one'}</a></div>` : ''}</div><div><div class="fig">${nf(e.issued)}</div><p style="font-weight:750">of ${nf(e.max)} issued</p></div></section>
  <section class="band sheet"><div class="grid">${all.map(b => `<div class="item">${sticker(b, e)}<span>${line(b)}</span></div>`).join('')}${Array.from({ length: empty }, (_, i) => slot(e.issued + 1 + i)).join('')}</div>${left > empty ? `<p class="lead">And ${nf(left - empty)} more places to fill.</p>` : ''}</section></div>`
}
/** The colours of the page of a collection. */
export const dress = e => { const w = WORLDS[worldOf(e.name)]; return { head: w.page, headink: w.ink, bg: w.page } }

// ---- "Mine": what is for sale and what can be minted. `me` is false before a wallet is connected. ----
export const forSale = (s, list, { me = false, can = true, soon = () => '', off = () => false } = {}) => list.map(x => tile(x, s.events.find(e => e.id === x.id), `<span class="tag">${ckb(x.listing.price)} test CKB</span><br>from ${esc(x.ownerName || short(x.owner))}${powers(x.rules)}${soon(x)}`, `<button class="btn" type="button" data-a="fill" data-k="${x.id}:${x.number}"${off(x) || !can ? ' disabled' : ''}>${me ? 'Buy' : 'Connect to buy'}</button>`)).join('') || '<p>Nothing for sale now.</p>'
/** The stickers alive, and those someone who is not connected can buy. */
export const alive = s => s.badges.filter(b => !b.burned && !b.revoked && !b.exportedTo)
export const offers = s => alive(s).filter(x => x.listing && !x.listing.only)
export const openOnes = s => s.events.filter(e => e.open && e.issued < e.max).sort((a, b) => (BigInt(b.price) > BigInt(a.price) ? 1 : -1))
export const mints = (list, { me = false, can = true } = {}) => list.map((e, i) => `<div class="mint" style="${paint(e.name)}"><div><h3>${esc(e.name)}</h3><p style="margin-top:8px">${BigInt(e.price) ? `The ${ckb(e.price)} test CKB go to the creator in the same transaction.` : 'Free: you pay only the network fee.'}${powers(e.powers) && powers(e.powers).replace('<br>t', ' T') + '.'}</p></div><div><div class="bar"><i style="width:${Math.max(2, e.issued / e.max * 100)}%"></i></div><p style="margin-top:8px">${nf(e.issued)} of ${nf(e.max)} minted</p></div><button class="btn" type="button"${i ? '' : ' id="mint"'} data-mint="${e.id}"${!can ? ' disabled' : ''}>${!me ? 'Connect to mint' : BigInt(e.price) ? `Mint number ${nf(e.issued + 1)} for ${ckb(e.price)} CKB` : `Mint number ${nf(e.issued + 1)} for free`}</button></div>`).join('')
/** The place of a sticker that is still being read: the real shape, with its words hidden. */
export const ghost = (n, button = 'Sell') => Array.from({ length: n }, () => `<div class="badge sk" aria-hidden="true"><div class="slot"></div><div><b class="skt">Collection no. 00</b><small><span class="skt">owned by your wallet, moving it costs a small network fee</span></small></div><div class="row"><span class="btn skt">${button}</span></div></div>`).join('')

// ---- the proof ----
/** What it is and whose, in one line. `base` is the address of its page. */
export function facts(B, base) {
  if (B.sample) return ''; const t = B.burned || B.revoked ? '' : `, owned by ${esc(B.ownerName ?? short(B.owner))}`
  return B.house ? `<a href="/c/${base.split('/')[2]}">${esc(B.event.name)} no. ${B.number}</a>${t}` : `Not made by this site. Number ${B.number} of collection ${short(B.id)}, made by ${short(B.event.organizer)}`
}
export const question = B => (B.house ? 'Is this sticker genuine?' : 'Is this sticker on chain?')
export const ownerLine = B => (B.file ? 'The picture travels in the transaction that issues it, and the sticker keeps its hash' : B.sample ? 'Drawn from 32 bytes' : !B.owner ? 'It has no owner any more' : `Owner: ${B.ownerName ?? B.owner.slice(0, 10) + '…' + B.owner.slice(-6)}`)
const KIND = { issue: 'Issued', mint: 'Minted', transfer: 'Changed owner', list: 'Put on sale', unlist: 'Taken off sale', fill: 'Sold', burn: 'Burned', swap: 'Swapped for another', export: 'Moved to another cell', import: 'Came from another cell', revoke: 'Revoked by the organizer', amend: 'Changed by the organizer' }
/** What has happened to a sticker, each with its transaction. */
export const past = history => history.map(h => `<li>${KIND[h.kind] ?? esc(h.kind)}${h.kind === 'list' ? ` at ${ckb(h.price)} CKB` : ''} <a href="https://testnet.explorer.nervos.org/transaction/${h.tx}" target="_blank" rel="noopener">${h.tx.slice(0, 12)}…</a></li>`).join('')
/** The 32 bytes of the content, to touch. */
export const bytesOf = (now, real = now) => [...now].map((b, i) => { const x = b.toString(16).padStart(2, '0'); return `<button type="button" data-i="${i}" class="${b !== real[i] ? 'x' : ''}" aria-label="byte ${i + 1}: ${x}">${x}</button>` }).join('')
/** What the pages of a proof say before the proof. A picture is heavy: the script asks for it. */
export function proof(B, base) {
  const no = c => (c ? ' ' : ' hidden'), title = `${B.event.name} no. ${B.number}`
  return { title, fill: { ...(B.file ? {} : { card: art({ ...B, name: B.event.name }) }), question: question(B), facts: facts(B, base), tag: no(B.sample), title: esc(title), owner: esc(ownerLine(B)), base, sim: no(B.sample), break: no(B.content), by: B.content ? bytesOf(unhex(B.content)) : '', hist: no(B.history.length), past: past(B.history) } }
}
