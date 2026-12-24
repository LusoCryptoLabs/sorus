// What stands between the site and strangers. Anyone can reach it, and anyone can put an event in
// the shard with whatever text they like, so nothing here trusts a request or an event's text.
const DAY = 86400000
/** How many times a day the bots act: for one address, and for everyone. A whole meetup can sit behind one address, so what one
 *  person gets is counted by owner, in `given`. */
export const LIMITS = { issue: [60, 600], given: [5, Infinity], offer: [3, 40], buy: [2, 10], relay: [60, 600] }
export const BUSY = 'the site is busy, try again in a minute'

export class Gate {
  constructor({ on = true, limits = LIMITS, perMinute = 180, now = Date.now } = {}) { Object.assign(this, { on, limits, perMinute, now, day: 0, minute: 0, used: new Map(), calls: new Map() }) }
  /** Counts one action of the bots, or refuses it. `who` is an address, or the owner for `given`. */
  take(kind, who) {
    if (!this.on) return; const day = Math.floor(this.now() / DAY); if (day !== this.day) { this.day = day; this.used.clear() }
    const [one, all] = this.limits[kind], mine = `${kind} ${who}`, n = this.used.get(mine) ?? 0, total = this.used.get(kind) ?? 0
    if (n >= one) throw new Error(kind === 'given' ? `you already got ${one} today, come back tomorrow for more`  : kind === 'buy' ? `our bot buys ${one} stickers a day from one connection, come back tomorrow` : 'too many people asked from this connection today, try from another one or tomorrow')
    if (total >= all) throw new Error('the bots have done all they do in a day, try again tomorrow')
    this.used.set(mine, n + 1).set(kind, total + 1)
  }
  /** Runs what was asked, counted as `asks`, [kind, who] each. What fails is not counted: nobody got anything. */
  async count(asks, f) {
    const back = []; try { for (const [kind, who] of asks) { this.take(kind, who); back.push(kind, `${kind} ${who}`) } return await f() } catch (e) { for (const k of back) if (this.used.get(k)) this.used.set(k, this.used.get(k) - 1); throw e }
  }
  /** True when an address asks for work too fast. */
  flood(ip) {
    if (!this.on) return false; const minute = Math.floor(this.now() / 60000); if (minute !== this.minute) { this.minute = minute; this.calls.clear() }
    const n = (this.calls.get(ip) ?? 0) + 1; this.calls.set(ip, n); return n > this.perMinute
  }
}
/** Who asks. The proxy in front writes x-real-ip; without one, the header is a stranger's word. An
 *  IPv6 home has a whole /64, so it counts as one. */
export function addressOf(req, proxied) {
  const ip = (proxied && req.headers['x-real-ip']) || req.socket.remoteAddress || '', v4 = ip.replace(/^::ffff:/i, ''); if (!v4.includes(':')) return v4
  const [a, b] = v4.toLowerCase().split('::'), head = a.split(':').filter(Boolean), tail = b === undefined ? [] : b.split(':').filter(Boolean)
  return [...head, ...Array(Math.max(0, 8 - head.length - tail.length)).fill('0'), ...tail].slice(0, 4).map(x => x.replace(/^0+(?=.)/, '')).join(':')
}
/** What an event says of itself, or a plain name when its text is not one of ours. */
export function describe(data) {
  let d = null; try { d = JSON.parse(Buffer.from(data ?? []).toString()) } catch {}
  const text = (x, n) => (typeof x === 'string' ? x.replace(/[\p{C}\s]+/gu, ' ').trim().slice(0, n) : '')
  return { name: text(d?.name, 60) || 'A collection with no name', kind: text(d?.kind, 20) }
}
/** The JSON a request carries, up to `max` bytes. */
export async function body(req, max = 65536) {
  let n = 0; const parts = []; for await (const d of req) { if ((n += d.length) > max) throw new Error('that is too much'); parts.push(d) }
  let o; try { o = JSON.parse(Buffer.concat(parts).toString() || '{}') } catch { throw new Error('not JSON') }
  if (!o || typeof o !== 'object' || Array.isArray(o)) throw new Error('not JSON'); return o
}
