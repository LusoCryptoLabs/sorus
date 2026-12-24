// What a person sees from the press to the end of an action. While the action needs the person, a
// panel in the middle covers the page: it names the step, counts the seconds and says what to do, so
// there is one action at a time and nobody presses twice. Once it is sent, it goes on in a line at
// the bottom, which survives a reload, and the page is free.
import { $, esc, explorer } from './ui.mjs'

// each step: its name in the list, the title of the panel, and a line under it
const STEPS = {
  open: ['Open', 'Opening the list of wallets', 'One moment.'],
  prepare: ['Prepare', 'Getting it ready', 'You do nothing yet.'],
  approve: ['Approve', 'Approve it in your wallet', 'Nothing changes until you do. This page waits for you.'],
  read: ['Connect', 'Your wallet answered', 'Reading your account.'],
  send: ['Send', 'Sending it', 'From here it cannot be cancelled.'],
  confirm: ['Confirm', 'Sent. Waiting for a block', 'It goes on by itself. You can close this and keep using the page.']
}
const KEPT = 'sorus:sent', KEEP = 30 * 60000 // a line is picked up again for half an hour
export const CANCELLED = 'cancelled here'
const lines = []; let front = null, note = null, popup = null, before = null, changed = () => {}
export const busy = () => !!front, going = key => lines.find(j => !j.over && j.key === key), waiting = kind => lines.filter(j => !j.over && j.kind === kind).length
export const onChange = f => { changed = f }

document.body.insertAdjacentHTML('beforeend', `<div id="job" hidden><div role="dialog" aria-modal="true" aria-labelledby="jt" tabindex="-1"><div id="jhead"><div id="jp"></div><p id="jw"></p></div><div role="status"><h2 id="jt"></h2><p id="jl"></p></div><ol id="jo"></ol><p id="js"><b aria-hidden="true"></b> <span role="status"></span></p><div class="row"><button class="btn" id="jy" type="button"></button><button class="btn g" id="jx" type="button"></button></div></div></div>`)
const text = (e, t) => { if (e.textContent !== t) e.textContent = t }

// a wallet opens a window of its own: kept, to bring it to the front or close it
const open = window.open.bind(window)
window.open = (...a) => { const w = open(...a); if (w && front) popup = w; return w }
const hasWindow = () => { try { return !!popup && !popup.closed } catch { return false } }
const inApp = () => document.querySelector('[data-testid=link-waiting]') // the Cellula app was opened instead of a window
function closeWallet() {
  try { popup?.close() } catch {} popup = null
  for (const b of [inApp()?.querySelector('button'), [...document.querySelectorAll('[data-testid=link-open] button')].pop(), $('joyid-block-dialog-reject')]) b?.click()
}

const seconds = j => Math.max(0, Math.floor((Date.now() - j.since) / 1000))
/** What to tell someone who has waited this long. */
function hint(j, s) {
  if (j.at === 'approve') return inApp() ? 'Approve it in your Cellula app, then come back here.' : s < 5 ? '' : hasWindow() ? 'You do not see the wallet? It may be behind this window.' : 'You do not see the wallet? Look for it in another window, or in its app.'
  if (j.at === 'confirm') return s < 60 ? '' : 'Slower than usual. It goes on by itself, and you do not need to do it again.'
  return s < 8 || j.ask ? '' : 'Slower than usual. It is still going, and you do not need to press again.'
}
function panel() {
  const j = front ?? lines.find(l => l.shown), box = $('job'), was = !box.hidden, on = !!j && !j.away
  if (on !== was) {
    if (on) before = document.activeElement
    box.hidden = !on; for (const e of document.querySelectorAll('body > :is(.top,section,main,footer,#status)')) e.inert = on
    if (on) box.firstElementChild.focus({ preventScroll: true }); else if (before?.isConnected) before.focus({ preventScroll: true })
  }
  if (!on) return
  const [, title, line] = STEPS[j.at], at = j.steps.indexOf(j.at)
  $('jp').innerHTML === (j.picture ?? '') || ($('jp').innerHTML = j.picture ?? ''); text($('jw'), j.what); $('job').dataset.is = j.over ?? (j.ask ? 'ask' : 'go')
  if (j.over) { text($('jt'), j.over === 'ok' ? 'Done' : 'Not done'); $('jl').innerHTML = j.html } else { text($('jt'), j.title ?? title); text($('jl'), j.line ?? line) }
  $('jo').innerHTML = j.steps.map((s, i) => `<li class="${j.over === 'ok' || i < at ? 'past' : i === at ? 'now' : ''}"${i === at ? ' aria-current="step"' : ''}>${STEPS[s][0]}</li>`).join('')
  const yes = j.over ? j.retry && 'Try again' : j.ask?.button; $('jy').hidden = !yes; if (yes) text($('jy'), yes); $('jy').onclick = () => (j.over ? again(j) : j.ask?.done())
  const free = j.over || j.tx, stop = !free && j.at !== 'send'; $('jx').hidden = !free && !stop; text($('jx'), free ? 'Close' : 'Cancel'); $('jx').onclick = () => (free ? hide(j) : j.cancel())
  tick()
}
/** The seconds, and what changes with them. The rest of the panel stays still. */
function tick() {
  for (const j of lines) { const e = $('status').querySelector(`[data-j="${j.no}"] i`); if (e && !j.over) text(e, `${seconds(j)} s`) }
  const j = front ?? lines.find(l => l.shown); if (!j || j.away) return
  const s = seconds(j), show = j.at === 'approve' && s >= 5 && hasWindow(); text($('js').firstElementChild, j.over || j.ask ? '' : `${s} s`); text($('js').lastElementChild, j.over ? '' : hint(j, s))
  if (!j.over && !j.ask) { $('jy').hidden = !show; if (show) { text($('jy'), 'Show the wallet'); $('jy').onclick = () => popup?.focus() } }
}
setInterval(tick, 500); document.addEventListener('visibilitychange', tick)
$('job').onkeydown = e => {
  if (e.key === 'Escape' && !$('jx').hidden) return $('jx').click()
  if (e.key !== 'Tab') return; const b = [$('jy'), $('jx')].filter(x => !x.hidden), i = b.indexOf(document.activeElement)
  if (!b.length || (e.shiftKey ? i <= 0 : i === b.length - 1)) { e.preventDefault(); b.at(e.shiftKey ? -1 : 0)?.focus() }
}

/** The lines at the bottom: what goes on, what ended, and a word from the page. */
function foot() {
  const link = h => ` <a href="${explorer(h)}" target="_blank" rel="noopener">${h.slice(0, 10)}…</a>`
  $('status').innerHTML = (note ? `<div class="line ${note.cls}" data-note>${note.html}</div>` : '') + lines.map(j => `<div class="line ${j.over ?? 'go'}" data-j="${j.no}">${j.over ? `<span>${j.html}${j.tx && j.over !== 'err' ? link(j.tx) : ''}</span>${j.retry ? '<button type="button" data-again>Try again</button>' : ''}<button type="button" class="x" data-x aria-label="Close">×</button>` : `<button type="button" data-open>${esc(j.what)}: sent, waiting for a block <i aria-hidden="true">${seconds(j)} s</i></button>${link(j.tx)}`}</div>`).join('')
}
$('status').addEventListener('click', e => {
  if (e.target.closest('a')) return; const row = e.target.closest('[data-j]'), j = row && lines.find(l => l.no === +row.dataset.j), b = e.target.closest('button')
  if (!row) { if (!b && note && !/keep/.test(note.cls)) say('') } else if (!j) row.remove(); else if (b?.matches('[data-again]')) again(j); else if (j.over) drop(j); else { j.shown = true; panel() }
})
export function say(html, cls = '') { note = html ? { html, cls } : null; foot() }
const store = () => { try { localStorage.setItem(KEPT, JSON.stringify(lines.filter(j => j.tx && !j.over).map(({ what, tx, key, kind, doing, since }) => ({ what, tx, key, kind, doing, since })))) } catch {} }
const drop = j => { const i = lines.indexOf(j); if (i >= 0) lines.splice(i, 1); if (front === j) front = null; store(); foot(); panel(); changed() }
const hide = j => { j.shown = false; if (front === j) drop(j); else panel() }
const again = j => { const f = j.retry; drop(j); f() }

let count = 0
class Job {
  constructor(o) { Object.assign(this, { no: ++count, since: Date.now(), at: o.steps[0], over: null }, o); this.stopped = new Promise((_, no) => { this.no_ = no }); this.stopped.catch(() => {}) }
  /** Moves on, or says something else about the same step. Ends here the work of a cancelled action. */
  step(at, title = null, line = null) {
    if (this.over || this.cut) throw new Error(CANCELLED)
    if (at !== this.at || title !== (this.title ?? null)) this.since = Date.now(); Object.assign(this, { at, title, line, ask: null, away: false }); panel()
  }
  /** Waits for a press: a browser opens a wallet's window only soon after one. */
  tap(title, line, button) { this.step(this.at, title, line); return Promise.race([new Promise(done => { this.ask = { button, done }; panel() }), this.stopped]) }
  /** The list of wallets is in front: the panel steps aside. */
  aside() { this.away = true; panel() }
  cancel() { if (this.over || this.tx || this.at === 'send') return; this.cut = true; closeWallet(); this.no_(new Error(CANCELLED)) }
  /** It has a transaction from now on, sent or about to be: a reload finds it again. */
  is(tx) { this.tx = tx; if (!lines.includes(this)) lines.push(this); store() }
  /** It was refused, so there is nothing to follow. */
  isNot() { this.tx = null; const i = lines.indexOf(this); if (i >= 0) lines.splice(i, 1); store() }
  /** Sent: the page is free again, and this goes on in a line at the bottom. */
  sent() { this.step('confirm'); if (front === this) front = null; popup = null; store(); foot(); panel(); changed() }
  /** The end. A failure the person has not seen yet stays in the panel; anything else is a line. */
  end(how, html, retry = null) {
    const inPanel = front === this && how === 'err'; Object.assign(this, { over: how, html, retry, ask: null, away: false })
    const i = lines.indexOf(this); if (inPanel) { if (i >= 0) lines.splice(i, 1) } else { if (front === this) front = null; if (i < 0) lines.push(this); if (how !== 'err') setTimeout(() => drop(this), 25000) }
    store(); foot(); panel(); changed()
  }
  quiet() { this.over = 'ok'; drop(this) }
}
/** Starts an action, in the same moment as the press. Nothing when another one needs the person. */
export function start(o) { if (front && !front.over) return null; for (const j of lines) j.shown = false; note = null; popup = null; front = new Job(o); foot(); panel(); changed(); return front }
/** What was sent before a reload and is not known to have ended. */
export function kept() {
  let old = []; try { old = JSON.parse(localStorage.getItem(KEPT) ?? '[]') } catch {}
  return (Array.isArray(old) ? old : []).filter(o => /^0x[0-9a-f]{64}$/.test(o?.tx) && Date.now() - o.since < KEEP).map(({ what, tx, key, kind, doing, since }) => {
    const j = new Job({ what: String(what), key, kind, doing: String(doing ?? ''), steps: ['send', 'confirm'] }); Object.assign(j, { at: 'confirm', since: Number(since), tx }); lines.push(j); return j
  })
}
export const show = foot
