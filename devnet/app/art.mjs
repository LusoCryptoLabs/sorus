// The drawing of a badge: a sticker, drawn from its key and its 32 bytes, so no two are alike.
// A collection picks one of the worlds below. The drawing is this site's, not the chain's.
import { badgeKey, unhex, H } from './prove.mjs'

const esc = s => String(s).replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`), hexOf = b => '0x' + [...b].map(x => x.toString(16).padStart(2, '0')).join('')
const f = n => +n.toFixed(1), times = (n, g) => Array.from({ length: n }, (_, i) => g(i)).join('')
const INK = '#14110f', W = 706, HGT = 584 // the picture inside the white border
let uid = 0

/** Colours of a collection: page, what sits on it, and a second colour. */
export const WORLDS = {
  tile: { page: '#1f49d6', ink: '#fff', pop: '#ffd21f' },
  stone: { page: '#ff9fc6', ink: INK, pop: '#d7263d' },
  patch: { page: '#ff7a1f', ink: INK, pop: '#fff' },
  print: { page: '#d92d2a', ink: '#fff', pop: '#ffd21f' },
  shape: { page: '#0b8f86', ink: '#fff', pop: '#ffd21f' },
  rose: { page: '#5fc8f2', ink: INK, pop: '#d7263d' },
}
const NAMED = { 'CKB Meetup Porto': 'tile', Pebbles: 'stone', 'CKB Workshop': 'patch', Prints: 'print', 'Member Card': 'shape', 'Encontro CKB Porto': 'tile', 'Oficina CKB': 'patch', Gravuras: 'print', 'Cartão de sócio': 'shape' }
export const worldOf = name => NAMED[name] ?? 'rose'

/** A stream of numbers from 0 to 1, always the same for the same badge. */
function dice(seed) { let n = 0, b = H(seed, [n]), i = 0; const r = () => { if (i > 30) { b = H(seed, [++n]); i = 0 } return (b[i++] * 256 + b[i++]) / 65536 }; r.of = a => a[Math.floor(r() * a.length)]; r.in = (a, z) => a + (z - a) * r(); r.int = (a, z) => Math.floor(r.in(a, z + 1)); return r }

const DRAW = {
  // four painted tiles, each a quarter turn of the last
  tile(r) {
    const [bg, a, b, c] = r.of([['#f4f7ff', '#1f49d6', '#0c2a8f', '#ffc61a'], ['#1f49d6', '#f4f7ff', '#ffc61a', '#0c2a8f'], ['#f4f7ff', '#2f7de0', '#12389f', '#ff7a1f'], ['#0c2a8f', '#8fc0ff', '#f4f7ff', '#ffc61a'], ['#ffc61a', '#1f49d6', '#f4f7ff', '#0c2a8f']])
    const S = 353, ring = r.in(120, 210), petal = r.in(120, 200), fat = r.in(34, 78), kind = r.int(0, 3), corner = r.in(60, 130), q =
      `<path d="M0 0H${f(ring)}A${f(ring)} ${f(ring)} 0 0 1 0 ${f(ring)}Z" fill="${a}"/><path d="M0 0H${f(ring * .62)}A${f(ring * .62)} ${f(ring * .62)} 0 0 1 0 ${f(ring * .62)}Z" fill="${bg}"/>`
      + `<g transform="rotate(45)"><path d="M40 0C${f(petal * .6)} ${f(-fat)} ${f(petal * 1.3)} ${f(-fat)} ${f(petal * 1.75)} 0C${f(petal * 1.3)} ${f(fat)} ${f(petal * .6)} ${f(fat)} 40 0Z" fill="${b}"/><path d="M80 0C${f(petal * .8)} ${f(-fat * .45)} ${f(petal * 1.2)} ${f(-fat * .45)} ${f(petal * 1.5)} 0C${f(petal * 1.2)} ${f(fat * .45)} ${f(petal * .8)} ${f(fat * .45)} 80 0Z" fill="${c}"/></g>`
      + `<circle cx="${S}" cy="${S}" r="${f(corner)}" fill="${a}"/><circle cx="${S}" cy="${S}" r="${f(corner * .62)}" fill="${c}"/><circle cx="${S}" cy="${S}" r="${f(corner * .3)}" fill="${bg}"/>`
      + [`<path d="M${S} 0V${f(S * .42)}L${f(S * .72)} 0Z M0 ${S}H${f(S * .42)}L0 ${f(S * .72)}Z" fill="${b}"/>`, `<path d="M${S} -70a70 70 0 0 0 0 140Z M-70 ${S}a70 70 0 0 1 140 0Z" fill="${c}"/>`, `<path d="M${f(S * .55)} 0L${S} -46V46Z M0 ${f(S * .55)}L-46 ${S}H46Z" fill="${a}"/>`, `<path d="M${S} 34H${f(ring + 20)}M34 ${S}V${f(ring + 20)}" stroke="${b}" stroke-width="16" stroke-linecap="round"/>`][kind]
    return `<rect width="${W}" height="${HGT}" fill="${bg}"/><g transform="translate(353 292)">${times(4, i => `<g transform="rotate(${i * 90})">${q}</g>`)}<circle r="${f(ring * .36)}" fill="${c}"/><circle r="${f(ring * .2)}" fill="${b}"/></g><path d="M353 0V${HGT}M0 292H${W}" stroke="#0002" stroke-width="3"/>`
  },
  // stones balanced on one another
  stone(r) {
    const sky = r.of(['#bfe3ff', '#ffe27a', '#ffd0e2', '#c9f0dd', '#ffb98a', '#e4defc']), ground = r.of(['#14110f', '#d7263d', '#1f49d6', '#0b8f86', '#ff7a1f']), n = r.int(2, 5), u = ++uid; let y = 500, out = '', defs = ''
    const rocks = r.of([['#2d2a32', '#6b6570', '#f2efe9', '#a39c95'], ['#443a35', '#c96f4a', '#f5e6d3', '#8d7a6b'], ['#25364d', '#7f97ad', '#eef2f4', '#53687f']])
    for (let i = 0; i < n; i++) {
      const w = r.in(150, 235) * (1 - i * .15) * (n < 4 ? 1.12 : .96), h = Math.min(w * r.in(.38, .7), 430 / n / 2 + 2), cx = 353 + r.in(-26, 26), cy = y - h, k = r.in(.42, .68), m = r.in(.42, .68), col = rocks[(i + r.int(0, 3)) % 4], light = col === rocks[2], id = `s${u}-${i}`
      const d = `M${f(cx - w)} ${f(cy + h * .2)}C${f(cx - w)} ${f(cy - h * k)} ${f(cx - w * m)} ${f(cy - h)} ${f(cx)} ${f(cy - h)}S${f(cx + w)} ${f(cy - h * m)} ${f(cx + w)} ${f(cy + h * .15)}S${f(cx + w * k)} ${f(cy + h)} ${f(cx)} ${f(cy + h)}S${f(cx - w)} ${f(cy + h * m)} ${f(cx - w)} ${f(cy + h * .2)}Z`
      defs += `<clipPath id="${id}"><path d="${d}"/></clipPath>`
      const vein = r() < .55 ? `<path d="M${f(cx - w)} ${f(cy + r.in(-h * .5, h * .5))}Q${f(cx)} ${f(cy + r.in(-h, h))} ${f(cx + w)} ${f(cy + r.in(-h * .5, h * .5))}" stroke="${light ? rocks[1] : rocks[2]}" stroke-width="${f(r.in(7, 24))}" fill="none"/>` : times(r.int(14, 26), () => `<circle cx="${f(cx + r.in(-w, w))}" cy="${f(cy + r.in(-h, h))}" r="${f(r.in(2, 8))}" fill="${light ? rocks[1] : rocks[2]}" opacity=".75"/>`)
      out += `<g clip-path="url(#${id})"><path d="${d}" fill="${col}"/>${vein}<path d="${d}" fill="none" stroke="#0004" stroke-width="${f(h * .62)}" transform="translate(${f(-w * .1)} ${f(h * .34)})"/><path d="M${f(cx - w * .5)} ${f(cy - h * .56)}Q${f(cx - w * .1)} ${f(cy - h * .86)} ${f(cx + w * .3)} ${f(cy - h * .7)}" stroke="#fff" stroke-opacity=".6" stroke-width="9" stroke-linecap="round" fill="none"/></g>`; y -= h * 2 - 5
    }
    return `<defs>${defs}</defs><rect width="${W}" height="${HGT}" fill="${sky}"/><circle cx="${f(r.of([150, 560]))}" cy="${f(r.in(110, 190))}" r="${f(r.in(54, 86))}" fill="#fff"/><path d="M0 ${f(r.in(440, 480))}Q353 ${f(r.in(420, 500))} ${W} ${f(r.in(440, 480))}V${HGT}H0Z" fill="${ground}"/><ellipse cx="400" cy="506" rx="250" ry="24" fill="#0005"/>${out}`
  },
  // a sewn patch with a tool
  patch(r) {
    const [bg, cloth, thread, tool] = r.of([['#ffd21f', '#1f49d6', '#fff', '#ffd21f'], ['#1f49d6', '#ff7a1f', '#14110f', '#fff'], ['#f3efe6', '#14110f', '#ff7a1f', '#fff'], ['#0b8f86', '#ffd21f', '#14110f', '#d92d2a'], ['#ff9fc6', '#d92d2a', '#fff', '#ffd21f']]), n = r.of([0, 6, 8, 12]), R = 246, pts = 180
    const edge = (R0) => times(pts, i => { const a = i / pts * Math.PI * 2, q = R0 + (n ? Math.cos(a * n) * (n > 8 ? 9 : 16) : 0); return (i ? 'L' : 'M') + f(353 + Math.cos(a) * q) + ' ' + f(292 + Math.sin(a) * q) }) + 'Z'
    const T = [ // spanner, hammer, gear, pencil, plug
      '<path d="M-26 170V-34A84 84 0 0 1-52-176V-104L0-72 52-104V-176A84 84 0 0 1 26-34V170A26 26 0 0 1-26 170Z"/>',
      '<path d="M-20-60H20V176A20 20 0 0 1-20 176ZM-124-164H70Q128-164 140-96L70-76H-124Z"/>',
      `<path fill-rule="evenodd" d="${times(48, i => { const a = i / 48 * Math.PI * 2, q = i % 6 < 3 ? 158 : 116; return (i ? 'L' : 'M') + f(Math.cos(a) * q) + ' ' + f(Math.sin(a) * q) })}ZM52 0A52 52 0 1 0-52 0 52 52 0 1 0 52 0Z"/>`,
      '<path d="M-38 96V-150Q-38-172-16-172H16Q38-172 38-150V96L0 178ZM-38-116H38M-38 96H38" stroke-linejoin="round"/>',
      '<path d="M-92-40H92V22A92 92 0 0 1 24 108V176H-24V108A92 92 0 0 1-92 22ZM-62-150H-26V-40H-62ZM26-150H62V-40H26Z"/>'][r.int(0, 4)]
    const weave = times(30, i => `M-20 ${f(i * 26)}L740 ${f(i * 26 - 190)}`)
    return `<rect width="${W}" height="${HGT}" fill="${bg}"/><path d="${weave}" stroke="#0001" stroke-width="9"/><path d="${edge(R)}" fill="#0003" transform="translate(12 16)"/><path d="${edge(R)}" fill="${cloth}"/><path d="${edge(R - 7)}" fill="none" stroke="${thread}" stroke-width="15" stroke-dasharray="5 3"/><path d="${edge(R - 34)}" fill="none" stroke="${thread}" stroke-width="5" stroke-dasharray="20 13" stroke-linecap="round"/><g transform="translate(353 292) rotate(${f(r.of([-38, -24, 24, 38]))}) scale(.92)" fill="${tool}" stroke="${thread}" stroke-width="7" stroke-dasharray="15 6">${T}</g>`
  },
  // a landscape cut in lines, one colour of ink and one of paper
  print(r) {
    const paper = '#f6f1e4', spot = r.of(['#d92d2a', '#ffb800', '#1f49d6', '#ff7a1f', '#0b8f86']), u = ++uid, sx = r.in(170, 540), sy = r.in(120, 220), sr = r.in(70, 124); let defs = '', out = ''
    const layers = r.int(3, 5)
    for (let i = 0; i < layers; i++) {
      const base = mixy(250, 510, i / (layers - 1)), amp = mixy(95, 26, i / layers), p1 = r.in(0, 7), p2 = r.in(0, 7), k1 = r.in(.005, .011), k2 = r.in(.014, .026), Y = x => base - Math.sin(x * k1 + p1) * amp - Math.sin(x * k2 + p2) * amp * .35
      const top = times(37, j => (j ? 'L' : 'M') + f(j * 20 - 6) + ' ' + f(Y(j * 20 - 6))), id = `g${u}-${i}`, slope = r.in(-.7, .7), gap = mixy(9, 17, i / layers), wide = mixy(2.6, 9, i / layers)
      defs += `<clipPath id="${id}"><path d="${top}V600H-6Z"/></clipPath>`
      out += `<g clip-path="url(#${id})"><rect width="${W}" height="${HGT}" fill="${i === layers - 1 && r() < .5 ? spot : paper}"/><path d="${times(Math.ceil(1640 / gap), j => `M${f(-460 + j * gap)} 0l${f(slope * 600)} 600`)}" stroke="${INK}" stroke-width="${f(wide)}"/></g><path d="${top}" fill="none" stroke="${INK}" stroke-width="7"/>`
    }
    const sky = times(26, i => { const y = 14 + i * 15; let d = '', x = -10; while (x < W) { const l = r.in(60, 300); d += `M${f(x)} ${y}h${f(l)}`; x += l + r.in(8, 60) } return d })
    return `<defs>${defs}</defs><rect width="${W}" height="${HGT}" fill="${paper}"/><path d="${sky}" stroke="${INK}" stroke-width="3.4"/><circle cx="${f(sx)}" cy="${f(sy)}" r="${f(sr)}" fill="${spot}" stroke="${INK}" stroke-width="7"/>${out}`
  },
  // a card of plain shapes on a grid
  shape(r) {
    const C = ['#0b8f86', '#ffd21f', '#d92d2a', '#14110f', '#f6f1e4', '#ff9fc6', '#1f49d6'], c = 176.5, r3 = 194.7; let out = ''
    for (let y = 0; y < 3; y++) for (let x = 0; x < 4; x++) {
      const a = r.of(C); let b = r.of(C); while (b === a) b = r.of(C); let e = r.of(C); while (e === b) e = r.of(C)
      const s = [`<path d="M0 0H100A100 100 0 0 1 0 100Z" fill="${b}"/><path d="M0 0H50A50 50 0 0 1 0 50Z" fill="${e}"/>`, `<circle cx="50" cy="50" r="40" fill="${b}"/><circle cx="50" cy="50" r="17" fill="${e}"/>`, `<path d="M0 0L100 100H0Z" fill="${b}"/>`, `<path d="M0 0H100A50 50 0 0 1 0 0ZM0 50H100A50 50 0 0 1 0 50Z" fill="${b}"/>`, `<path d="M50 0V100M0 50H100" stroke="${b}" stroke-width="30"/>`, `<path d="M0 12H100M0 37H100M0 62H100M0 87H100" stroke="${b}" stroke-width="12"/>`, `<path d="M0 0H50V50H100V100H50V50H0Z" fill="${b}"/>`][r.int(0, 6)]
      out += `<g transform="translate(${f(x * c)} ${f(y * r3)}) scale(1.77 1.952)"><path d="M0 0H100V100H0Z" fill="${a}"/><g transform="rotate(${r.int(0, 3) * 90} 50 50)">${s}</g></g>`
    }
    return out
  },
  // guilloche curves, for a collection this site knows nothing about
  rose(r) {
    const [bg, a, b] = r.of([['#14110f', '#ffd21f', '#ff7a1f'], ['#fff', '#d92d2a', '#1f49d6'], ['#1f49d6', '#fff', '#5fc8f2'], ['#ffd21f', '#14110f', '#d92d2a']]), n = r.int(5, 11), m = n * 2 + r.int(0, 4), w = r.in(12, 26)
    return `<rect width="${W}" height="${HGT}" fill="${bg}"/>` + times(15, i => { const R = 60 + i * 15, p = i * .22; return `<path d="${times(150, j => { const t = j / 150 * Math.PI * 2, q = R + Math.sin(t * n + p) * w + Math.sin(t * m - p * 2) * w * .5; return (j ? 'L' : 'M') + f(353 + Math.cos(t) * q) + ' ' + f(292 + Math.sin(t) * q) })}Z" fill="none" stroke="${i % 3 ? a : b}" stroke-width="3.4"/>` })
  },
}
const mixy = (a, b, t) => a + (b - a) * t
const wrap = (label, inner) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 770 770" font-family="Archivo,Arial,sans-serif" role="img" aria-label="${esc(label)}">${inner}</svg>`

/** The picture a badge carries. The bytes come from the transaction that issued it, and are drawn
 *  only when their hash is the badge's content; a server cannot put another picture there. */
export function picture(file, content) {
  const b = Uint8Array.from(atob(file), c => c.charCodeAt(0)); if (hexOf(H(new TextEncoder().encode('badge file'), b)) !== content) return null
  const n = b[0], mime = new TextDecoder().decode(b.slice(1, 1 + n)); if (!/^image\/(png|jpeg|webp|avif|gif)$/.test(mime)) return null
  let s = ''; for (let i = 1 + n; i < b.length; i += 8192) s += String.fromCharCode(...b.subarray(i, Math.min(b.length, i + 8192)))
  const id = 'p' + ++uid; return wrap('The picture of the sticker', `<defs><clipPath id="${id}"><rect width="770" height="770" rx="40"/></clipPath></defs><image clip-path="url(#${id})" width="770" height="770" preserveAspectRatio="xMidYMid slice" href="data:${mime};base64,${btoa(s)}"/>`)
}
/** The sticker of a badge. A kind with a card of its own brings it in `svg`. */
export function art({ id, number, name, content, svg, file }) {
  if (svg) return svg
  if (file) { const p = picture(file, content); if (p) return p }
  const world = worldOf(name), W0 = WORLDS[world], u = 'a' + ++uid, title = [...name].length > 25 ? [...name].slice(0, 24).join('') + '…' : name, no = String(number), box = Math.max(100, 46 + no.length * 40)
  const inner = content ? DRAW[world](dice(H(badgeKey(unhex(id), number), unhex(content)))) : `<rect width="${W}" height="${HGT}" fill="#e4dfd8"/><path d="${times(30, i => `M${i * 46 - 580} ${HGT}l${HGT} -${HGT}`)}" stroke="#fff" stroke-width="12"/>`
  return wrap(`${name} no. ${number}`, `<defs><clipPath id="${u}"><rect width="${W}" height="${HGT}" rx="20"/></clipPath></defs><rect width="770" height="770" rx="40" fill="#fff"/><g transform="translate(32 32)" clip-path="url(#${u})">${inner}</g>`
    + `<rect x="32" y="640" width="${box}" height="98" rx="20" fill="${content ? W0.page : '#a39c95'}"/><text x="${32 + box / 2}" y="713" text-anchor="middle" font-size="68" font-weight="900" fill="${content ? W0.ink : '#fff'}">${no}</text><text x="${box + 54}" y="706" font-size="${title.length > 18 ? 36 : 46}" font-weight="850" letter-spacing="-1" fill="${INK}">${esc(title)}</text>`)
}
