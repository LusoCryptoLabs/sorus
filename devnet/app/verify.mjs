// Puts a badge inside verify.py. The event's name was written by whoever made the event, and
// people run this file: nothing in it may end the Python string it sits in.
import { readFileSync } from 'node:fs'

const escape = json => json.replace(/[^\x20-\x26\x28-\x5b\x5d-\x7e\n]/g, c => (c === '\\' ? '\\\\' : '\\\\u' + c.charCodeAt(0).toString(16).padStart(4, '0')))
const hex = x => (x instanceof Uint8Array ? '0x' + Buffer.from(x).toString('hex') : x)
export function verify(b) {
  const data = { name: b.event.name, id: b.id, number: b.number, burned: !!b.burned, revoked: !!b.revoked, owner: b.owner ?? null, content: b.content ?? null, seq: b.seq ?? 0, rules: b.rules ?? null, listing: b.sale ?? null, proof: b.proof, type: { codeHash: b.type.codeHash, hashType: b.type.hashType, args: b.type.args } }
  return readFileSync(new URL('verify.py', import.meta.url), 'utf8').replace('@BADGE@', () => escape(JSON.stringify(data, (k, x) => hex(x), 1)))
}
