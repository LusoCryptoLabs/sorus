// The proof as a show. What moves is what is computed: the card breaks into its 32 bytes, the
// light climbs the real tree fork by fork, and the colour at the end is the comparison with the
// root a public node gives. The far, small points are scenery and are not badges.
import { badgeKey, climb, unhex, valueOf } from './prove.mjs'
import { $, art, given, here, wait } from './ui.mjs'
import { facts, question } from './views.mjs'

const at = here()
let S
try { S = await import('./show-stage.mjs') } catch (e) { console.log(e.message); location.replace(at.base + '/sums'); await new Promise(() => {}) }
const { V, mix, cl, HOT, OK, INK, calm, U, core, tree, plant, spark, K, card, tween, show, world } = S
let B = null, key = null

// ---- sound, only when asked for ----
let ac = null, on = false
$('snd').onclick = () => { on = !on; ac ??= new AudioContext(); ac.resume(); $('snd').textContent = 'Sound: ' + (on ? 'on' : 'off'); $('snd').setAttribute('aria-pressed', on); note(440, .2) }
function note(f, len = .5, type = 'sine', vol = .16, to = f) { if (!on) return; const t = ac.currentTime, o = ac.createOscillator(), g = ac.createGain(); o.type = type; o.frequency.setValueAtTime(f, t); o.frequency.exponentialRampToValueAtTime(to, t + len); g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(.0001, t + len); o.connect(g).connect(ac.destination); o.start(); o.stop(t + len) }
const buzz = p => { try { navigator.vibrate?.(p) } catch {} }

// ---- the proof ----
async function chainRoot(node = B.node) {
  const t = B.type, r = await fetch(node, { signal: AbortSignal.timeout(20000), method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ id: 1, jsonrpc: '2.0', method: 'get_cells', params: [{ script: { code_hash: t.codeHash, hash_type: t.hashType, args: t.args }, script_type: 'type', script_search_mode: 'exact' }, 'asc', '0x2'] }) })
  const c = (await r.json()).result.objects; if (c.length !== 1) throw new Error('the node did not return the cell')
  return '0x' + c[0].output_data.slice(4, 68)
}
const say = (t, dim) => { $('sub').textContent = t; $('sub').className = dim ? 'dim' : '' }
function word(t, cls = '') { const w = $('word'); w.hidden = !t; w.className = cls; w.replaceChildren(...[...t].map((c, i) => { const e = document.createElement('i'); e.textContent = c; e.style.setProperty('--i', i); return e })) }
const decode = (root, ms) => tween(ms, k => { $('hash').textContent = [...root.slice(2)].map((c, i) => (i / 64 < k ? c : '0123456789abcdef'[Math.random() * 16 | 0])).join('') }, k => k)
async function get() {
  let j = given('badge'); if (!j) { const r = await fetch('/api/badge?' + at.query); j = await r.json(); if (!r.ok) throw new Error(j.error) }
  B = j; key = badgeKey(unhex(B.id), B.number); plant(B.keys.map(unhex), key)
}
const placed = p => p.clone().applyEuler(world.rotation)

const fit = () => show.fit(Math.max($('top').getBoundingClientRect().bottom, $('snd').getBoundingClientRect().bottom) + 6, $('bot').getBoundingClientRect().top - 6)
new ResizeObserver(fit).observe($('bot')); addEventListener('resize', fit)

async function prove(fake) {
  if (show.busy) return; show.busy = true; show.hold(); const aim = show.aim
  $('go').hidden = $('after').hidden = $('name').hidden = true; word(''); $('hash').textContent = ''
  try {
    show.face(tree.leaf); say(B.sample ? 'Using the example tree…' : 'Asking a public node for the root…', true)
    const done = wait($('sub')); let root; try { root = B.sample ? B.root : await chainRoot(); if (!B.sample && root !== B.root) { await get(); root = await chainRoot() } } finally { done() } // the shard moved meanwhile
    const content = unhex(B.content ?? '0x'); let bad = -1
    if (fake) { bad = Math.random() * 32 | 0; content[bad] = (content[bad] + 1 + (Math.random() * 254 | 0)) & 255 }
    const r = climb(key, valueOf(B, content), unhex(B.proof)), good = r.root === root
    U.uWave.value = -9; core.uCol.value.copy(HOT); core.uPow.value = 1; K.uRim.value.setRGB(0, 0, 0); K.uBad.value = -1; spark.visible = false
    for (const p of tree.path) { p.uP.value = 0; p.colour.copy(fake ? HOT : INK) } for (const n of tree.neighbours) n.uP.value = 0
    if (K.uBreak.value > 0) { const b = K.uBreak.value; await tween(350, k => { K.uBreak.value = b * (1 - k) }) }
    if (fake) { K.uBad.value = bad; show.shake = .5; buzz(60); note(120, .4, 'sawtooth', .1); say(`I changed byte ${bad + 1} of 32. Will it pass?`); await tween(1500, () => {}) }

    // 1. the card breaks into its 32 bytes and becomes one light, at its leaf
    show.face(tree.leaf); say('32 bytes become a hash.'); note(180, 1.6, 'triangle', .14, 900); buzz(15)
    await tween(750, k => { K.uBreak.value = .3 * k; K.uHeat.value = .12 * k }, k => 1 - (1 - k) ** 3)
    show.hold(); const leaf = placed(tree.leaf); card.release(leaf); aim.k = 1.1; aim.cam.copy(leaf).setLength(leaf.length() + 5.2).add(V(0, 1, 0)); aim.look.copy(leaf)
    await tween(1500, k => { K.uBreak.value = mix(.3, 1, k); K.uHeat.value = .12 + k * .5 }, k => k * k)
    card.visible = false; spark.move(tree.leaf, true); spark.visible = true; note(660, .5); buzz(20); core.uPow.value = .6

    // 2. fork by fork, joining the neighbour's hash each time
    aim.k = 2.6
    for (let i = 0; i < tree.path.length; i++) {
      const s = r.steps[i], p = tree.path[i]; let joined = false
      say(`Neighbour ${i + 1} of ${tree.path.length}: ${s.mine.slice(2, 8)} + ${s.other.slice(2, 8)} = ${s.up.slice(2, 8)}`)
      await tween(1150, k => {
        const o = p.curve.getPoint(k), w = placed(o); p.uP.value = k; tree.neighbours[i].uP.value = cl((k - .25) / .75); spark.move(o)
        if (w.lengthSq() > .01) { aim.cam.copy(w).add(w.clone().setLength(3.3 + (1 - k) * .6)).add(V(-w.z, 0, w.x).setLength(1.5)).add(V(0, .9, 0)); aim.look.copy(w).multiplyScalar(.55) }
        if (k > .97 && !joined) { joined = true; note(520 * 1.26 ** (i + 1), .7, 'triangle', .18); buzz(18); show.shake = .12 }
      })
    }

    // 3. the light meets the cell, and the comparison decides the colour
    const c = good ? OK : HOT; U.uWin.value.copy(c); core.uCol.value.copy(c); spark.visible = false; for (const p of tree.path) p.colour.copy(c)
    $('flash').style.background = good ? '#d8ffe9' : '#ff2a1c'; if (!calm) $('flash').animate([{ opacity: good ? .7 : .5 }, { opacity: 0 }], { duration: 700, easing: 'ease-out' })
    show.shake = good ? .7 : 1.6; aim.k = 1.5; show.home()
    if (good) { buzz([40, 60, 120]); [262, 330, 392, 523, 784].forEach((f, i) => setTimeout(() => note(f, 2.2, 'triangle', .11), i * 70)); note(60, 1.4, 'sine', .4, 32) } else { buzz([200, 60, 200]); note(110, 1.5, 'sawtooth', .16, 38); note(116, 1.5, 'square', .06, 41) }
    tween(500, k => { core.uPow.value = .6 + 3 * Math.sin(k * Math.PI) + k * .4 }); tween(2600, k => { U.uWave.value = mix(-1, 14, k) }, k => 1 - (1 - k) ** 2)
    word(!good ? 'Forged' : B.burned ? 'Burned' : B.revoked ? 'Cancelled' : B.house ? 'Genuine' : 'On chain', !good || B.burned || B.revoked ? 'no' : B.house ? 'ok' : '')
    say(good ? (B.sample ? 'It matches the example tree.' : B.burned ? 'Its owner destroyed it, and the chain confirms it. It no longer counts.' : B.revoked ? 'The organizer cancelled it, and the chain confirms it. It no longer counts.' : B.house ? 'It is on chain. Your device has just proven it.' : 'It is on chain. Anyone can make a collection that looks like another, so check who made this one.') : fake ? 'One byte changed, and the root is no longer the same.' : 'The computed root is not the one on chain.')
    await tween(900, () => {}); card.hold(); card.visible = true; K.uHeat.value = 0; decode(r.root, 1300); K.uRim.value.copy(c).multiplyScalar(.6)
    await tween(1500, k => { K.uBreak.value = good ? 1 - k : mix(1, .24, k) }, k => 1 - (1 - k) ** 3)
    $('fake').hidden = !B.content; $('fake').className = fake ? 'btn g' : 'btn'; $('again').textContent = fake ? 'Prove the real one' : 'Again'; $('again').className = fake ? 'btn' : 'btn g'; $('after').hidden = false
  } catch (e) { K.uBreak.value = 0; card.hold(); card.visible = true; show.home(); spark.visible = false; word(''); $('name').hidden = $('go').hidden = false; say('Could not prove it now: ' + String(e.message || e).slice(0, 120)) }
  show.busy = false; document.body.dataset.done = (+document.body.dataset.done || 0) + 1
}
$('go').onclick = $('again').onclick = () => prove(false); $('fake').onclick = () => prove(true)

// ---- "I do not believe it": ways to check that do not go through this page ----
function doubts() {
  if (B.sample) { $('ways').hidden = true; $('intro').textContent = 'This is only an example and is not on any chain, so there is nothing to check outside. Try it with a real sticker.'; const a = document.createElement('a'); a.className = 'btn'; a.href = '/'; a.textContent = 'Choose a real sticker'; a.style.marginTop = '14px'; $('intro').after(a) }
  $('doubt').onclick = () => { fill(); $('dlg').showModal() }; $('x').onclick = () => $('dlg').close(); $('dlg').onclick = e => { if (e.target === $('dlg')) $('dlg').close() }
  const file = `/verify.py?id=${B.id}&n=${B.number}`; if (!B.sample) $('dl').href = file + '&file'
  $('rd').onclick = async () => { const s = $('src'); if (s.hidden) s.textContent = await (await fetch(file)).text(); s.hidden = !s.hidden; $('rd').textContent = s.hidden ? 'Read the code' : 'Hide the code' }
  $('cp').onclick = async () => { const t = B.root.slice(2); try { await navigator.clipboard.writeText(t) } catch { const i = document.createElement('textarea'); i.value = t; $('dlg').append(i); i.select(); document.execCommand('copy'); i.remove() } $('cp').textContent = 'Copied'; setTimeout(() => { $('cp').textContent = 'Copy the root' }, 1800) }
  $('ask').onclick = async () => {
    const mine = $('url').value.trim(), list = mine ? [mine] : ['https://testnet.ckb.dev/', 'https://testnet.ckbapp.dev/']; $('ask').disabled = true; $('ask').textContent = 'Asking…'
    const rows = list.map(u => { const d = document.createElement('div'); d.className = 'mono'; d.textContent = u; return d }); $('nodes').replaceChildren(...rows); const waits = rows.map(wait)
    await Promise.all(list.map(async (u, i) => { const v = document.createElement('div'); try { const r = await chainRoot(u), same = r === B.root; v.className = same ? 'y' : 'n'; v.textContent = (same ? 'The same root: ' : 'Another root: ') + r.slice(2) } catch { v.className = 'n'; v.textContent = 'It did not answer this browser. A node of yours has to accept requests from pages (CORS); the Python file does not need that.' } waits[i](); rows[i].append(v) })); $('ask').disabled = false; $('ask').textContent = 'Ask'
  }
}
function fill() { if (B.sample) return; const s = (t, c) => { const e = document.createElement('span'); e.textContent = t; e.className = c; return e }; $('cd').replaceChildren(s('0x03', 'm'), s(B.root.slice(2), 'r'), s('… (one more byte follows)', 'm')); $('ex').href = 'https://testnet.explorer.nervos.org/transaction/' + B.tip }

const read = wait($('sub'))
try {
  await get(); read(); await card.paint(art({ ...B, name: B.event.name })); S.start(); $('ghost').classList.add('gone'); setTimeout(() => $('ghost').remove(), 1300); $('name').textContent = question(B); $('facts').innerHTML = facts(B, at.base); document.title = `${B.event.name} no. ${B.number} · Sorus`; $('tag').hidden = !B.sample; $('math').href = at.base + '/sums'; doubts()
  say(B.burned || B.revoked ? `It says it was ${B.burned ? 'burned' : 'revoked'}. Ask for the proof.` : B.sample ? 'Ask for the proof.' : 'It says it is on chain. Ask for the proof.'); tween(1700, k => { K.uIn.value = k }, k => k)
  $('go').disabled = false; document.body.dataset.ready = 1
} catch (e) { read(); for (const x of document.querySelectorAll('.skt,#ghost')) x.remove(); say('The sticker could not be read: ' + String(e.message || e).slice(0, 120)) }
