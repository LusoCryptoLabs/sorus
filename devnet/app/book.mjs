// The album as a book. Wide screens show two pages at a time, narrow ones a page.
// A leaf turns as paper does: it folds along the line halfway between its corner and the finger.
import { $, art, ckb, esc, nf, paint, plural, rulesOf, slot, sticker } from './ui.mjs'

const calm = matchMedia('(prefers-reduced-motion: reduce)').matches, narrow = matchMedia('(max-width: 699px)')
/** The first places of a collection: what was issued, then what is still to come. */
export function places(e, badges, n) {
  const all = badges.filter(b => b.id === e.id && !b.exportedTo).sort((a, b) => !a.content - !b.content || b.number - a.number), show = all.slice(0, n).sort((a, b) => a.number - b.number)
  return show.map(b => sticker(b, e)).join('') + Array.from({ length: Math.max(0, Math.min(n - show.length, e.max - e.issued)) }, (_, i) => slot(e.issued + 1 + i)).join('')
}
const front = $('cover').innerHTML // the page comes with it
const about = (e, n) => `<div class="pg"><h2>${esc(e.name)}</h2><ul>${rulesOf(e).map(t => `<li>${esc(t)}</li>`).join('')}</ul><div class="fig">${nf(e.issued)}</div><p>of ${nf(e.max)} issued</p><a class="more" href="/c/${e.slug}">See the collection</a></div>`

export function book(events, badges) {
  const el = $('book'), last = events.length; let at = 0, one = narrow.matches, W = 1, H = 1, leaves = [], raf = 0, prev = 0
  const side = (cls, style, inner) => `<div class="side ${cls}" style="${style}">${inner}</div>`
  function build() {
    one = narrow.matches; el.classList.toggle('one', one)
    const f = [side('cover', '', front)], b = [] // the front and the back of each leaf
    for (const e of events) {
      const six = `<div class="six">${places(e, badges, 6)}</div>`
      if (one) f.push(side('', paint(e.name), `<div class="pg both"><div><h2>${esc(e.name)}</h2><p>${nf(e.issued)} of ${nf(e.max)} issued. <a href="/c/${e.slug}">See the collection</a></p></div>${six}</div>`))
      else { b.push(side('back', paint(e.name), about(e))); f.push(side('', paint(e.name), six)) }
    }
    if (one) f.forEach((_, i) => b.push(side('back paper', i ? paint(events[i - 1].name) : '--page:#d92d2a', '')))
    el.innerHTML = f.map((x, i) => `<div class="half under"><i></i></div><div class="half front">${x}</div><div class="half fly">${b[i] ?? ''}</div>`).join('')
    leaves = f.map((_, i) => { const [under, front, fly] = [...el.children].slice(i * 3, i * 3 + 3), back = fly.firstElementChild; if (back) back.insertAdjacentHTML('beforeend', '<i class="curl"></i>'); return { i, under, front, fly, back, curl: back?.lastElementChild, over: i < at, x: 0, y: 0, cy: 0, move: null } })
    size(); lay()
  }
  function size() { W = el.clientWidth / (one ? 1 : 2); H = el.clientHeight; for (const l of leaves) { l.move = null; rest(l) } }
  function rest(l) { l.move = null; l.x = l.over ? -W : W; l.y = l.cy; draw(l) }
  /** Folds a leaf so that its free corner (W, cy) lands on (x, y). The origin is the top of the spine. */
  function draw(l) {
    const { i, front, fly, under, back, curl } = l, dx = W - l.x, dy = l.cy - l.y, d = Math.hypot(dx, dy), flat = d < 1, done = !l.move && l.over
    const flying = leaves.filter(q => q.move).map(q => q.i), low = Math.min(at, ...flying), high = Math.max(at, ...flying) // what can still be seen under a turning leaf
    front.style.visibility = done || (!l.move && i > high + 1) ? 'hidden' : ''; fly.style.visibility = flat || (done && (one || i < low - 1)) ? 'hidden' : ''; under.style.visibility = l.move && !flat ? 'visible' : ''
    front.style.zIndex = 50 - i; under.style.zIndex = 50 - i; fly.style.zIndex = !l.move ? i : l.x > 0 ? 99 - i : 60 + i
    if (i === 0) el.style.setProperty('--shut', Math.max(0, Math.min(1, (l.x + W) / (2 * W))))
    if (flat || done || !back) { front.style.clipPath = fly.style.clipPath = ''; if (back) back.style.transform = ''; if (curl) curl.style.opacity = 0; return }
    const nx = dx / d, ny = dy / d, fx = (W + l.x) / 2, fy = (l.cy + l.y) / 2, far = 3 * (W + H), pt = (t, k) => `${(fx - ny * t - nx * k).toFixed(1)}px ${(fy + nx * t - ny * k).toFixed(1)}px`
    front.style.clipPath = fly.style.clipPath = `polygon(${pt(-far, 0)},${pt(far, 0)},${pt(far, far)},${pt(-far, far)})`
    const k = 2 * (fx * nx + fy * ny)
    back.style.transform = `matrix(${2 * nx * nx - 1},${2 * nx * ny},${-2 * nx * ny},${1 - 2 * ny * ny},${k * nx},${k * ny})`
    const lift = Math.sin(Math.PI * Math.min(1, d / (2 * W))), wide = Math.min(d / 2, W * (.12 + .4 * lift))
    curl.style.opacity = Math.min(1, lift * 3); curl.style.transform = `translate(${-fx}px,${fy}px) rotate(${Math.atan2(ny, -nx)}rad) scaleX(${wide / 100})`
    under.firstChild.style.opacity = Math.min(1, lift * 2); under.firstChild.style.transform = `translate(${fx}px,${fy}px) rotate(${Math.atan2(ny, nx)}rad) scaleX(${wide * .8 / 100})`
  }
  /** Paper does not stretch: the corner stays within reach of both ends of the spine. */
  function put(l, x, y) {
    for (const [oy, r] of [[l.cy, W], [H - l.cy, Math.hypot(W, H)]]) { const d = Math.hypot(x, y - oy); if (d > r) { x *= r / d; y = oy + (y - oy) * r / d } }
    l.x = x; l.y = y
  }
  const arc = (l, x) => (l.cy ? -1 : 1) * Math.min(.13 * H, .3 * W) * Math.sin(Math.PI * Math.max(0, Math.min(1, (W - x) / (2 * W))))
  function step(now) {
    const dt = Math.min(50, now - prev); prev = now; let busy = false
    for (const l of leaves) {
      const m = l.move; if (!m) continue
      if (m.goal) { const k = 1 - Math.exp(-dt / m.lag); put(l, l.x + (m.goal[0] - l.x) * k, l.y + (m.goal[1] - l.y) * k); busy = true; draw(l); continue }
      m.t = Math.min(1, m.t + dt / m.ms); const e = m.fast ? 1 - (1 - m.t) ** 3 : m.t < .5 ? 4 * m.t ** 3 : 1 - (2 - 2 * m.t) ** 3 / 2, x = m.x + (m.to - m.x) * e
      if (m.t === 1) { rest(l); lay(); continue }
      put(l, x, l.cy + m.off * (1 - e) + arc(l, x)); busy = true; draw(l)
    }
    raf = busy ? requestAnimationFrame(step) : 0
  }
  const run = () => { if (!raf) { prev = performance.now(); raf = requestAnimationFrame(step) } }
  function land(l, over, fast) {
    l.over = over; const to = over ? -W : W; if (calm) return rest(l)
    l.move = { t: 0, x: l.x, to, off: l.y - l.cy - arc(l, l.x), fast, ms: fast ? 260 + 380 * Math.abs(to - l.x) / (2 * W) : 950 }; draw(l); run()
  }
  function hold(l, cy) { if (!l.move) { l.cy = cy; l.y = cy } l.move = { goal: [l.x, l.y], lag: 28 }; run() }
  function lay() {
    for (const l of leaves) { l.front.inert = l.i !== at; l.fly.inert = one || l.i !== at - 1; if (!l.move) draw(l) }
    $('prev').disabled = at === 0; $('next').disabled = at === last; $('where').textContent = at ? events[at - 1].name : 'Cover'
  }
  const go = n => { const t = Math.max(0, Math.min(last, n)); if (t === at) return; const l = leaves[t > at ? at : t], on = t > at; peek = null; if (!l.move) { l.cy = H; l.y = H } at = t; land(l, on, false); lay() }
  $('prev').onclick = () => go(at - 1); $('next').onclick = () => go(at + 1)
  el.onkeydown = e => { if (e.key === 'ArrowRight') go(at + 1); if (e.key === 'ArrowLeft') go(at - 1) }

  let grab = null, peek = null, moved = false
  const local = e => { const r = el.getBoundingClientRect(); return [e.clientX - r.left - (one ? 0 : W), e.clientY - r.top] }
  const unpeek = () => { if (peek) { land(peek, peek.over, true); peek = null } }
  el.onpointerdown = e => { if (e.button) return; const [x, y] = local(e); moved = false; grab = { x, y, cx: e.clientX, cy: e.clientY, l: null, v: 0, px: e.clientX, pt: e.timeStamp } }
  el.onpointermove = e => {
    if (!grab) { // a mouse near an outer edge lifts the corner
      if (e.pointerType !== 'mouse' || calm) return
      const [x, y] = local(e), l = y > H * .6 && x > W * .8 ? leaves[at] : !one && y > H * .6 && x < -W * .8 ? leaves[at - 1] : null, ok = l?.back && !(at === last && l.i === at) ? l : null
      if (ok === peek) return; unpeek(); if (!ok || ok.move) return
      peek = ok; hold(ok, H); ok.move = { goal: [(ok.over ? -1 : 1) * W * .84, H - W * .1], lag: 90 }; return
    }
    const dx = e.clientX - grab.cx
    if (!grab.l) {
      if (Math.abs(dx) < 7 || Math.abs(dx) < Math.abs(e.clientY - grab.cy)) return
      const on = dx < 0, l = leaves[on ? at : at - 1]; moved = true
      if (!l || (on && at === last)) { grab = null; return }
      unpeek(); grab.l = l; grab.on = on; grab.from = l.move ? l.x : on ? W : -W; hold(l, grab.y > H / 2 ? H : 0); lay(); try { el.setPointerCapture(e.pointerId) } catch {}
    }
    const l = grab.l, reach = Math.max(W * .55, grab.on ? grab.x + (one ? 0 : W) : W - grab.x), x = Math.max(-W, Math.min(W, grab.from + dx * 2 * W / reach)), dt = e.timeStamp - grab.pt
    if (dt > 0) { grab.v = grab.v * .4 + .6 * (e.clientX - grab.px) / dt; grab.px = e.clientX; grab.pt = e.timeStamp }
    l.move.goal = [x, l.cy + arc(l, x) + (e.clientY - grab.cy) * .5]
  }
  el.onpointerup = el.onpointercancel = e => {
    const g = grab; grab = null; if (!g?.l) return
    const v = e.timeStamp - g.pt > 90 ? 0 : g.v, over = e.type === 'pointercancel' ? !g.on : Math.abs(v) > .35 ? v < 0 : g.l.move.goal[0] < 0
    at = over ? g.l.i + 1 : g.l.i; land(g.l, over, true); lay()
  }
  el.onpointerleave = () => { if (!grab) unpeek() }
  el.ondragstart = e => e.preventDefault()
  el.addEventListener('click', e => { if (moved) { e.preventDefault(); moved = false; return } if (e.target.closest('a')) return; const [x] = local(e); go(at + (at === 0 || x > (one ? W * .25 : 0) ? 1 : -1)) })
  narrow.addEventListener('change', build); build(); new ResizeObserver(() => { if (Math.abs(el.clientWidth / (one ? 1 : 2) - W) > .5) size() }).observe(el); setTimeout(() => at || grab || go(1), calm ? 0 : 900)
}
