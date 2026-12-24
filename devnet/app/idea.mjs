// A few stickers and the real hash of CKB: change one and see how far it reaches.
import { $, art } from './ui.mjs'
import { H, hex } from './prove.mjs'

const small = matchMedia('(max-width: 699px)').matches // four on a phone, so each can be touched
const NAMES = ['CKB Meetup Porto', 'Pebbles', 'CKB Workshop', 'Member Card', 'Prints', 'Pebbles', 'CKB Meetup Porto', 'Prints'].slice(0, small ? 4 : 8), bytes = NAMES.map((_, i) => H([i, 7]))
const WIDE = small ? 400 : 760, STEP = WIDE / NAMES.length, X = i => (i + .5) * STEP, SIDE = small ? 92 : 86, TOP = Math.log2(NAMES.length), Y = Array.from({ length: TOP + 1 }, (_, l) => 150 + l * 95), MID = WIDE / 2, FOOT = Y[TOP]
const pic = i => art({ id: hex(H([i])), number: i + 1, name: NAMES[i], content: hex(bytes[i]) }).replace('<svg ', `<svg width="${SIDE}" height="${SIDE}" `)
function levels() { const L = [bytes.map(b => H(b))]; while (L.at(-1).length > 1) { const p = L.at(-1); L.push(Array.from({ length: p.length / 2 }, (_, i) => H(p[2 * i], p[2 * i + 1]))) } return L }
const at = (l, i) => X((i + .5) * 2 ** l - .5)
$('tree').setAttribute('viewBox', `0 0 ${WIDE} ${FOOT + 120}`)
function draw(hot = -1) {
  const L = levels(), root = hex(L[TOP][0]).slice(2); let lines = '', dots = ''
  for (let l = 0; l < TOP; l++) L[l].forEach((h, i) => { const on = hot >= 0 && hot >> l === i, a = [at(l, i), Y[l]], b = [at(l + 1, i >> 1), Y[l + 1]], d = `<path class="${on ? 'hot' : ''}" d="M${a}C${a[0]} ${a[1] + 48} ${b[0]} ${b[1] - 48} ${b}"/>`; lines = on ? lines + d : d + lines })
  for (let l = 1; l < TOP; l++) L[l].forEach((h, i) => { dots += `<circle class="${hot >= 0 && hot >> l === i ? 'hot' : ''}" cx="${at(l, i)}" cy="${Y[l]}" r="9"/>` })
  const box = small ? 392 : 540, long = small ? 356 : 490
  $('tree').innerHTML = NAMES.map((n, i) => `<path class="${hot === i ? 'hot' : ''}" d="M${X(i)} 110V150"/>`).join('') + lines + dots + NAMES.map((n, i) => `<g class="lf" data-i="${i}" role="button" tabindex="0" aria-label="Change sticker ${i + 1}" transform="translate(${X(i) - SIDE / 2} ${118 - SIDE})">${pic(i)}</g>`).join('')
    + `<rect class="cell" x="${MID - box / 2}" y="${FOOT}" width="${box}" height="104" rx="18"/><text x="${MID}" y="${FOOT + 32}" text-anchor="middle" style="fill:#14110f;font:850 19px Archivo">The cell keeps this</text>` + [0, 32].map((k, j) => `<text x="${MID}" y="${FOOT + 59 + j * 24}" text-anchor="middle" textLength="${long}" style="fill:#14110f;font-size:${small ? 17 : 19}px">${root.slice(k, k + 32)}</text>`).join('')
  return root
}
let old = draw()
function change(i) { bytes[i] = H(bytes[i]); const now = draw(i), same = [...now].filter((c, k) => c === old[k]).length; old = now; $('tell').textContent = `You changed sticker ${i + 1}. ${TOP + 1} hashes changed, from the sticker up to the root, and ${64 - same} of the 64 digits of the root.` }
$('tree').onclick = e => { const g = e.target.closest('.lf'); if (g) change(+g.dataset.i) }
$('tree').onkeydown = e => { const g = e.target.closest('.lf'); if (g && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); const i = g.dataset.i; change(+i); $('tree').querySelector(`[data-i="${i}"]`).focus() } }
$('put').innerHTML = art({ id: hex(H([9])), number: 5, name: 'Prints', content: hex(H([3, 3])) }).replace('<svg ', '<svg x="106" y="104" width="92" height="92" ')
document.body.dataset.ready = 1
