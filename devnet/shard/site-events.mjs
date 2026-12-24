// The events of the test site on testnet, all of one organizer. An event's id comes from its
// organizer and a salt, so these are the same for the trial that made them and for the site.
import * as S from './shard.mjs'

const CKB = 100000000n, salt = s => S.H(Buffer.from('badge site/' + s)), data = o => Buffer.from(JSON.stringify(o))
export const pebbleContents = Array.from({ length: 8 }, (_, i) => new Uint8Array(32).fill(0x11 + i)), pebbles = S.commitment(pebbleContents, 8)
export const siteEvents = org => ({
  porto: S.act.create(org, salt('porto'), 1000, S.TERMS, data({ name: 'CKB Meetup Porto', date: '2026-12-22', kind: 'badge' })),
  pebbles: S.act.create(org, salt('pebbles'), 8, { ...S.TERMS, open: true, price: 100n * CKB, dnaRoot: pebbles.root }, data({ name: 'Pebbles', kind: 'collection' })),
  oficina: S.act.create(org, salt('oficina'), 100, { ...S.TERMS, bound: true }, data({ name: 'CKB Workshop', kind: 'badge' })),
  gravuras: S.act.create(org, salt('gravuras'), 20, { ...S.TERMS, royalty: 500 }, data({ name: 'Prints', kind: 'collection' })),
})
