// The "your year on CKB" badge: the numbers of the card are the 32 bytes of the badge's content,
// so a reader draws the card from the chain alone. The login itself is not stored, only the
// first 8 bytes of its hash: who knows the login can check it, and the mark is drawn from it.
//
//   version(1)=1 | year u16 | day u16 (days since 2020-01-01) | commits u24 | 12 months, 4 bits
//   each (0 to 8) | busiest month | active weeks | weeks counted | top % (0: not shown) |
//   rank u16 | people u16 | since month | since year - 2000 | login hash(8)
import { H } from '../shard/shard.mjs'

const DAY0 = Date.UTC(2020, 0, 1)
const same = (a, b) => a.every((v, i) => v === b[i])
export const loginHash = login => H(Buffer.from('github:' + login.toLowerCase())).slice(0, 8)
/** The salt of a year's event: its id comes from this and from the organizer. */
export const yearSalt = year => H(Buffer.from('ckb-pulse/year/' + year))

/** x is what Pulse computes: { login, year, commits, months[12], best, weeks, weeksOf, top, rank, people, since 'YYYY-MM' }. */
export function encodeYear(x, now = Date.now()) {
  const int = (v, max, what) => { if (!Number.isInteger(v) || v < 0 || v > max) throw new Error('bad ' + what); return v }
  const b = Buffer.alloc(32), max = Math.max(1, ...x.months)
  if (x.months.length !== 12) throw new Error('bad months')
  b[0] = 1
  b.writeUInt16LE(int(x.year, 65535, 'year'), 1)
  b.writeUInt16LE(int(Math.floor((now - DAY0) / 864e5), 65535, 'day'), 3)
  b.writeUIntLE(int(x.commits, 0xffffff, 'commits'), 5, 3)
  const lv = x.months.map(v => (v ? Math.max(1, Math.round(Math.sqrt(int(v, 0xffffff, 'month') / max) * 8)) : 0))
  for (let i = 0; i < 6; i++) b[8 + i] = lv[2 * i] | (lv[2 * i + 1] << 4)
  b[14] = int(x.best, 11, 'busiest month'); b[15] = int(x.weeks, 53, 'weeks'); b[16] = int(x.weeksOf, 53, 'weeks counted')
  b[17] = int(x.top ?? 0, 100, 'top'); b.writeUInt16LE(int(x.rank, 65535, 'rank'), 18); b.writeUInt16LE(int(x.people, 65535, 'people'), 20)
  const [y, m] = String(x.since).split('-').map(Number)
  b[22] = int(m - 1, 11, 'since month'); b[23] = int(y - 2000, 255, 'since year')
  b.set(loginHash(x.login), 24)
  return new Uint8Array(b)
}
export function decodeYear(content) {
  const b = Buffer.from(content)
  if (b.length !== 32 || b[0] !== 1) throw new Error('not a year badge')
  return {
    year: b.readUInt16LE(1), day: new Date(DAY0 + b.readUInt16LE(3) * 864e5).toISOString().slice(0, 10), commits: b.readUIntLE(5, 3),
    levels: Array.from({ length: 12 }, (_, i) => (i % 2 ? b[8 + (i >> 1)] >> 4 : b[8 + (i >> 1)] & 15)),
    best: b[14], weeks: b[15], weeksOf: b[16], top: b[17] || null, rank: b.readUInt16LE(18), people: b.readUInt16LE(20),
    sinceMonth: b[22], sinceYear: 2000 + b[23], who: new Uint8Array(b.subarray(24)),
  }
}
export const isOf = (content, login) => same([...content].slice(24), [...loginHash(login)])

const EN = { commits: 'commits to CKB projects', weeks: 'weeks active', top: 'Top', no: 'No.', of: 'of', since: 'on CKB since', until: 'until', months: 'Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec' }
const LEVEL = [2, 12, 24, 38, 52, 68, 84, 102, 120]
const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c])
/** The card, from the content alone. `login` is printed only when it is the one the content names. */
export function yearCard(content, { login = '', number = 0, words = {} } = {}) {
  const d = decodeYear(content), w = { ...EN, ...words }, M = w.months.split(' ')
  const T = (x, y, s, z, o = '') => `<text x="${x}" y="${y}" font-size="${z}" ${o}>${esc(s)}</text>`
  const mono = 'font-family="Space Mono,ui-monospace,Consolas,monospace"', mut = 'fill="#8A857B"'
  let mark = ''
  for (let r = 0; r < 7; r++) for (let c = 0; c < 7; c++) {
    const i = r * 4 + Math.min(c, 6 - c), on = (d.who[i >> 3] >> (i & 7)) & 1
    mark += `<rect x="${556 + c * 24}" y="${110 + r * 24}" width="20" height="20" rx="4" fill="${on ? (r === 3 && c === 3 ? '#E10600' : '#F4F1EB') : '#262626'}"/>`
  }
  const bars = d.levels.map((v, i) => `<rect x="${50 + i * 56}" y="${560 - LEVEL[v]}" width="47" height="${LEVEL[v]}" rx="3" fill="${i === d.best ? '#E10600' : '#F4F1EB'}"/>` + T(73 + i * 56, 584, M[i][0].toUpperCase(), 14, `${mut} text-anchor="middle"`)).join('')
  const name = login && isOf(content, login) ? '@' + login : ''
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 770 770" font-family="Archivo,Arial,Helvetica,sans-serif" fill="#F4F1EB" role="img" aria-label="${esc(`${name} ${d.year}: ${d.commits} ${w.commits}`)}"><rect width="770" height="770" rx="28" fill="#121212"/>`
    + `<text x="50" y="76" font-size="18" letter-spacing="1.6" ${mono}><tspan font-weight="700">CKB PULSE</tspan><tspan ${mut}> / WRAPPED${number ? ' #' + number : ''}</tspan></text>` + T(720, 76, d.year, 18, `${mono} font-weight="700" text-anchor="end"`)
    + (name ? T(50, 140, name, name.length > 20 ? 24 : 32, 'font-weight="700"') : '') + mark
    + T(44, 372, d.commits, 150, 'font-weight="900" letter-spacing="-4"') + T(50, 412, w.commits, 26, mut) + bars
    + '<rect x="50" y="610" width="670" height="1" fill="#2b2b2b"/>'
    + T(50, 672, `${d.weeks} / ${d.weeksOf}`, 44, 'font-weight="800"') + T(50, 702, w.weeks, 19, mut)
    + (d.top ? T(285, 672, `${w.top} ${d.top}%`, 44, 'font-weight="800"') + T(285, 702, `${w.no} ${d.rank} ${w.of} ${d.people}`, 18, `${mono} ${mut}`) : T(285, 672, `${w.no} ${d.rank}`, 44, 'font-weight="800"') + T(285, 702, `${w.of} ${d.people}`, 18, `${mono} ${mut}`))
    + T(720, 672, `${M[d.sinceMonth]} ${d.sinceYear}`, 44, 'font-weight="800" text-anchor="end"') + T(720, 702, w.since, 19, `${mut} text-anchor="end"`)
    + T(50, 744, `${w.until} ${d.day}`, 16, `${mono} ${mut}`) + '</svg>'
}
