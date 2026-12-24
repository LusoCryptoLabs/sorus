// The proof page. The server gives the badge and its path in the tree; this browser asks a public
// node for the shard's cell, redoes the hashes and compares. Nothing is signed or sent.
import { badgeKey, bit, climb, forks, hex, unhex, valueOf } from './prove.mjs'
import { $, art, given, here, wait } from './ui.mjs'
import { bytesOf, ownerLine, past } from './views.mjs'

const at = here()
const calm = matchMedia('(prefers-reduced-motion: reduce)').matches
const sleep = ms => new Promise(r => setTimeout(r, calm ? 0 : ms)), nf = n => n.toLocaleString('en')
const C = { ink: '#f4f1eb', dim: '#9a958b', line: '#3a3a3a', acc: '#ff4438', ok: '#35e08f', bg: '#08070a', soft: '#6b675f' }
let B = null, key = null, fake = null, busy = false

// ---- the tree: leaves on the rim, forks inside, the cell in the centre ----
function Tree(cv) {
  const g = cv.getContext('2d'), X = v => S / 2 + v * S * .445
  let T = null, S = 0, still = null, real = 0
  const t = { light: null, get neighbours() { return T.path.length - 1 } }
  t.off = () => { t.light = { upto: -1, t: 0, color: C.acc, done: null } }
  t.whole = color => { t.light = { upto: 1e9, t: 1, color, done: color } }
  t.off()
  /** Leaves evenly round the rim; a fork sits further in the more badges it holds, the root in the centre. */
  t.plan = (keys, realCount) => {
    real = realCount
    const root = forks(keys), n = keys.length, leaves = [], path = []
    const walk = node => {
      if (node.bit === undefined) { node.c = 1; node.a = (leaves.length + .5) / n * Math.PI * 2 - Math.PI / 2; leaves.push(node) }
      else { walk(node.l); walk(node.r); node.c = node.l.c + node.r.c; node.a = (node.l.a * node.l.c + node.r.a * node.r.c) / node.c }
      const q = node.c === n ? 0 : (1 - Math.log(node.c) / Math.log(n)) ** .8; node.x = Math.cos(node.a) * q; node.y = Math.sin(node.a) * q
    }
    walk(root)
    for (let node = root; ;) { path.unshift(node); if (node.bit === undefined) break; node = bit(key, node.bit) ? node.r : node.l }
    T = { root, leaves, path, n }; t.still(); t.draw()
  }
  t.still = () => {
    still = document.createElement('canvas'); still.width = still.height = cv.width
    const k = still.getContext('2d'); k.scale(cv.width / S, cv.width / S)
    const few = T.n < 60, thin = few ? 1.6 : 1, a = few ? .38 : Math.max(.09, .34 - Math.log10(T.n) * .06)
    k.strokeStyle = C.ink; k.globalAlpha = a
    const e = node => { if (node.bit === undefined) return; for (const c of [node.l, node.r]) { k.lineWidth = thin * (.45 + Math.log(node.c) / Math.log(T.n) * 1.1); k.beginPath(); k.moveTo(X(node.x), X(node.y)); const m = Math.hypot(node.x, node.y) * .55 + Math.hypot(c.x, c.y) * .45; k.quadraticCurveTo(X(Math.cos(c.a) * m), X(Math.sin(c.a) * m), X(c.x), X(c.y)); k.stroke(); e(c) } }
    e(T.root)
    const r = Math.max(.7, Math.min(8, S * .75 / T.n))
    for (const pass of [0, 1]) for (const l of T.leaves) { const mine = l.i < real; if (+mine !== pass) continue; k.globalAlpha = mine ? 1 : .55; k.fillStyle = mine ? C.ink : C.dim; k.beginPath(); k.arc(X(l.x), X(l.y), mine ? Math.max(3, r) : r, 0, 7); k.fill() }
  }
  const curve = (a, b, k) => { // from child a up to parent b, the first part k of it
    const m = Math.hypot(b.x, b.y) * .55 + Math.hypot(a.x, a.y) * .45, c = { x: Math.cos(a.a) * m, y: Math.sin(a.a) * m }
    const q = u => ({ x: (1 - u) ** 2 * a.x + 2 * u * (1 - u) * c.x + u * u * b.x, y: (1 - u) ** 2 * a.y + 2 * u * (1 - u) * c.y + u * u * b.y })
    g.beginPath(); g.moveTo(X(a.x), X(a.y)); for (let i = 1; i <= 16; i++) { const o = q(k * i / 16); g.lineTo(X(o.x), X(o.y)) } g.stroke(); return q(k)
  }
  t.draw = () => {
    const L = t.light, p = T.path, dot = (o, r, c) => { g.fillStyle = c; g.beginPath(); g.arc(X(o.x), X(o.y), r, 0, 7); g.fill() }, slim = T.n > 60
    g.setTransform(cv.width / S, 0, 0, cv.width / S, 0, 0); g.clearRect(0, 0, S, S); g.drawImage(still, 0, 0, S, S); g.lineCap = 'round'
    let head = p[0]
    for (let i = 0; i < p.length - 1 && i <= L.upto; i++) {
      const a = p[i], b = p[i + 1], k = i < L.upto ? 1 : L.t, o = b.l === a ? b.r : b.l
      if (k > .45) { g.globalAlpha = Math.min(1, (k - .45) * 2); g.lineWidth = slim ? 1.4 : 2; g.strokeStyle = C.ink; curve(o, b, 1); dot(o, slim ? 2.4 : 4.5, C.ink); g.globalAlpha = 1 } // the neighbour whose hash is joined
      g.lineWidth = slim ? 3 : 4; g.strokeStyle = L.color; head = curve(a, b, k)
    }
    dot(p[0], slim ? 8 : 11, L.color); dot(p[0], slim ? 3.5 : 5, C.bg)
    if (L.upto >= 0 && !L.done) dot(head, 7, C.ink)
    const c = L.done ?? C.ink, z = L.done ? 21 : 17 // the cell
    g.fillStyle = C.bg; g.fillRect(S / 2 - z - 5, S / 2 - z - 5, z * 2 + 10, z * 2 + 10); g.strokeStyle = c; g.lineWidth = 3; g.strokeRect(S / 2 - z, S / 2 - z, z * 2, z * 2)
    if (L.done) { g.fillStyle = c; g.fillRect(S / 2 - z + 6, S / 2 - z + 6, z * 2 - 12, z * 2 - 12) }
  }
  t.size = () => { S = cv.clientWidth || 300; cv.width = cv.height = Math.round(S * Math.min(2.5, devicePixelRatio || 1)); if (T) { t.still(); t.draw() } }
  t.size(); return t
}
const tree = Tree($('cv')), big = Tree($('cv2'))
const tween = (ms, f) => new Promise(done => { if (calm) { f(1); return done() } const t0 = performance.now(), step = t => { const k = Math.max(0, Math.min(1, (t - t0) / ms)); f(k * k * (3 - 2 * k)); k < 1 ? requestAnimationFrame(step) : done() }; requestAnimationFrame(step) })

// ---- the real tree, and an imagined one around it ----
const imagined = []
let next = 0
function population() {
  const v = +$('grow').value, x = v ? Math.round(10 ** (1 + v / 100 * 3)) : 0, live = B.badges.filter(b => !b.burned && !b.revoked).length
  while (imagined.length < x) imagined.push(crypto.getRandomValues(new Uint8Array(32)))
  const real = B.keys.map(unhex); big.whole(C.ok); big.plan(real.concat(imagined.slice(0, x)), real.length)
  $('nb').textContent = nf(live + x); $('nbl').textContent = x ? `stickers: ${live} real, the rest imagined` : 'stickers alive today, in this cell'
  $('np').textContent = big.neighbours
}
$('grow').oninput = () => { cancelAnimationFrame(next); next = requestAnimationFrame(population) }

// ---- proving ----
async function chainRoot() {
  const t = B.type, r = await fetch(B.node, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ id: 1, jsonrpc: '2.0', method: 'get_cells', params: [{ script: { code_hash: t.codeHash, hash_type: t.hashType, args: t.args }, script_type: 'type', script_search_mode: 'exact' }, 'asc', '0x2'] }) })
  const c = (await r.json()).result.objects
  if (c.length !== 1) throw new Error('the node did not return the cell')
  return { root: '0x' + c[0].output_data.slice(4, 68), capacity: BigInt(c[0].output.capacity) }
}
const say = (html, cls = '') => { $('say').className = cls; $('say').innerHTML = html }
const grid = (el, h, other) => { el.innerHTML = [...h.slice(2)].map((c, i) => `<span class="${other ? (c === other[i + 2] ? 'y' : 'n') : ''}">${c}</span>`).join('') }
const compute = content => climb(key, valueOf(B, content), unhex(B.proof))

async function prove() {
  if (busy) return; busy = true; $('go').disabled = true; $('cmp').hidden = true
  try {
    say(B.sample ? 'Example: comparing with the example tree…' : 'Asking a public CKB node for the cell…')
    const done = wait($('say')); let chain; try {
      chain = B.sample ? { root: B.root } : await chainRoot()
      if (!B.sample && chain.root !== B.root) { await get(); chain = await chainRoot() } // someone used the shard meanwhile
    } finally { done() }
    const t0 = performance.now(), r = compute(fake ?? unhex(B.content ?? '0x')), ms = performance.now() - t0
    const light = tree.light = { upto: 0, t: 0, color: fake ? C.acc : C.ok, done: null }
    for (let i = 0; i < r.steps.length; i++) {
      const s = r.steps[i]; light.upto = i
      say(`Sum ${i + 1} of ${r.steps.length}: my hash <b>${s.mine.slice(2, 8)}</b> joined with the neighbour <b>${s.other.slice(2, 8)}</b> gives ${s.up.slice(2, 8)}.`)
      await tween(950, t => { light.t = t; tree.draw() })
    }
    const good = r.root === chain.root
    light.done = good ? C.ok : C.acc; light.t = 1; tree.draw()
    $('cmp').hidden = false; $('r2l').textContent = B.sample ? 'The root of the example tree' : 'The root on chain, as a public node gives it'
    grid($('r1'), r.root); grid($('r2'), chain.root); await sleep(350); grid($('r1'), r.root, chain.root)
    const t = `${r.steps.length} neighbours, ${ms < 1 ? 'less than 1' : Math.round(ms)} ms of sums`
    say(good ? (B.sample ? `<b>It matches</b> the example tree. ${t}.` : `<b>It matches.</b> ${B.burned || B.revoked ? `This sticker was ${B.burned ? 'burned' : 'revoked'}` : 'This sticker, with this owner and this content, is on chain'}. ${t}, done here.`)
      : fake ? '<b>No match.</b> One byte changed, and the whole root comes out different.' : '<b>No match.</b> The computed root is not the one on chain.', good ? 'ok' : 'bad')
    if (B.content) $('break').hidden = false
  } catch (e) { say('Could not prove it now: ' + String(e.message || e).replace(/[<>&]/g, '').slice(0, 140) + '. Try again.', 'bad'); tree.off(); tree.draw() }
  busy = false; $('go').disabled = false; $('go').textContent = 'Prove it again'
}
$('go').onclick = prove
function bytesUI() {
  const real = unhex(B.content), now = fake ?? real
  $('by').innerHTML = bytesOf(now, real)
  $('fix').hidden = !fake
}
$('by').onclick = e => { const b = e.target.closest('button'); if (!b || busy) return; const real = unhex(B.content), i = +b.dataset.i; fake = real.slice(); fake[i] = (real[i] + 1 + Math.floor(Math.random() * 254)) & 255; bytesUI(); $('tree').scrollIntoView({ behavior: calm ? 'auto' : 'smooth', block: 'start' }); prove() }
$('fix').onclick = () => { if (busy) return; fake = null; bytesUI(); $('tree').scrollIntoView({ behavior: calm ? 'auto' : 'smooth', block: 'start' }); prove() }

// ---- the card ----
function alive() { // the year card draws itself: bars grow, the number counts, the mark fills in
  const svg = $('card').querySelector('svg'); if (calm || !B.svg || !svg.animate) return
  const rects = [...svg.querySelectorAll('rect')]
  rects.filter(r => r.getAttribute('rx') === '3').forEach((r, i) => { r.style.transformBox = 'fill-box'; r.style.transformOrigin = 'bottom'; r.animate([{ transform: 'scaleY(0)' }, { transform: 'scaleY(1)' }], { duration: 700, delay: 500 + i * 70, easing: 'cubic-bezier(.2,.9,.3,1)', fill: 'backwards' }) })
  rects.filter(r => r.getAttribute('rx') === '4').forEach((r, i) => r.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 260, delay: 100 + (i * 37 % 49) * 22, fill: 'backwards' }))
  const t = [...svg.querySelectorAll('text')].find(x => x.getAttribute('font-size') === '150'), n = +t.textContent
  tween(1500, k => { t.textContent = Math.round(n * k) })
}

async function get() {
  let j = given('badge'); if (!j) { const r = await fetch('/api/badge?' + at.query); j = await r.json(); if (!r.ok) throw new Error(j.error) }
  B = j; key = badgeKey(unhex(B.id), B.number); const k = B.keys.map(unhex); tree.plan(k, k.length)
}
const read = wait($('say'))
try {
  await get(); read()
  $('sim').hidden = !B.sample; $('card').innerHTML = art({ ...B, name: B.event.name }); $('back').href = at.base; $('name').textContent = `${B.event.name} no. ${B.number}`
  $('own').textContent = ownerLine(B)
  $('cap').textContent = nf(Number(BigInt(B.capacity) / 100000000n))
  $('hist').hidden = !B.history.length; $('hl').innerHTML = past(B.history)
  $('break').hidden = !B.content; if (B.content) bytesUI()
  population()
  $('go').disabled = false; say('This sticker says it is on chain. Ask it to prove it.'); alive()
  const ro = new ResizeObserver(() => { tree.size(); big.size() }); ro.observe($('tree'))
  document.body.dataset.ready = 1
} catch (e) { read(); for (const x of document.querySelectorAll('.sk,.skt')) x.remove(); say('The sticker could not be read: ' + String(e.message || e).replace(/[<>&]/g, '').slice(0, 140), 'bad') }
