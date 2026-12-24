// Writes ../../vectors/shard-v3.json: the test vectors of SPEC.md. They are produced here in
// JavaScript and checked by contracts/tests/tests/vectors.rs, which recomputes the hashes and texts
// in Rust and runs every transaction against both scripts in CKB-VM.
// Needs the reference binaries in ../../bin/final: node devnet/shard/vectors.mjs
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import { ccc } from '@ckb-ccc/core'
import { p256 } from '@noble/curves/nist.js'
import { sha256 } from '@noble/hashes/sha2.js'
import * as S from './shard.mjs'

const { act, hex, bytes, ZERO, H, u8, u16 } = S, CKB = 100000000n, here = p => new URL(p, import.meta.url)
const dataHash = n => ccc.hashCkb(readFileSync(here('../../bin/final/' + n)))
const TYPE = dataHash('badge-shard'), GUARD = dataHash('badge-guard')
// A lock that accepts everything (ckb-always-success-script 0.0.1), for actors and payees.
const ANY = '0xe683b04139344768348499c23eb1326d5a52d6db006c0d2fece00a831f3660d7'
const script = (code_hash, hash_type, args) => ({ code_hash, hash_type, args })
const hashOf = s => bytes(ccc.Script.from({ codeHash: s.code_hash, hashType: s.hash_type, args: s.args }).hash())
const guard = script(GUARD, 'data2', '0x'), shardOf = n => script(TYPE, 'data2', '0x' + n.repeat(32) + GUARD.slice(2))
const type = shardOf('51'), other = shardOf('52'), SHARD = hashOf(type), OTHER = hashOf(other)
const token = script(ANY, 'data1', '0x99'), TOKEN = hashOf(token) // stands for a token's type
const P = Object.fromEntries(['org', 'ana', 'joao', 'maria', 'press'].map((k, i) => [k, script(ANY, 'data1', hex(u8(i + 1)))]))
const ID = Object.fromEntries(Object.entries(P).map(([k, s]) => [k, hashOf(s)]))
const C = n => new Uint8Array(32).fill(n), T0 = 1767225600 // 2026-01-01, the time of the shard's block

// Test keys. Never use them for anything else.
const K0 = '0x' + '11'.repeat(32), key0 = new ccc.SignerCkbPrivateKey(new ccc.ClientPublicTestnet(), K0)
const PKH0 = bytes(ccc.hashCkb(key0.publicKey)).slice(0, 20), ZOE = S.keyOwner(PKH0, 0)
const K1 = new Uint8Array(32).fill(0x7a), PUB1 = p256.getPublicKey(K1, false).slice(1), PKH1 = bytes(ccc.hashCkb(PUB1)).slice(0, 20), PIA = S.keyOwner(PKH1, 1)
const AUTH_DATA = ccc.bytesConcat(sha256(Buffer.from('testnet.joyid.dev')), [5], [0, 0, 0, 9])
const texts = [], signatures = []
const textOf = (action, b, ls, until) => { const t = S.text(SHARD, action, b, ls, until); texts.push({ action, event_id: hex(b.id), number: b.number, seq: b.seq, lines: ls.map(([k, v]) => [k, String(v)]), until: String(until), shard: hex(SHARD), text: t }); return t }
async function byKey(action, b, ls, until = 0) {
  const text = textOf(action, b, ls, until), signature = (await key0.signMessage(text)).signature
  signatures.push({ alg: 0, private_key: K0, public_key: key0.publicKey, key_hash: hex(PKH0), owner: hex(ZOE), text, digest: hex(H(Buffer.from('Nervos Message:'), Buffer.from(text))), signature })
  return S.signed(0, until, ccc.bytesConcat(PKH0, signature))
}
function byPass(action, b, ls, until = 0, kind = 'webauthn.get') {
  const text = textOf(action, b, ls, until), cd = Buffer.from(JSON.stringify({ type: kind, challenge: Buffer.from(text).toString('base64url'), origin: 'https://testnet.joyid.dev', crossOrigin: false }))
  const digest = sha256(ccc.bytesConcat(AUTH_DATA, sha256(cd))), sig = p256.sign(digest, K1, { prehash: false })
  signatures.push({ alg: 1, private_key: hex(K1), public_key: hex(PUB1), key_hash: hex(PKH1), owner: hex(PIA), text, authenticator_data: hex(AUTH_DATA), client_data: cd.toString(), digest: hex(digest), signature: hex(sig) })
  return S.signed(1, until, ccc.bytesConcat(PKH1, u16(AUTH_DATA.length), AUTH_DATA, u16(cd.length), cd, PUB1, sig))
}

// ---- transactions: two shards, each with its own history ----
const world = () => ({ state: new S.State(), root: hex(ZERO) }), W = { main: world(), other: world() }, CAP = 300n * CKB
const transactions = []
/** o: { pay: [[who, amount, 'token'?]], expect, on, source, heat, since, headers: [seconds], born: the time of the shard's block, given as a header dep, break, alone } */
function tx(name, actor, acts, o = {}) {
  const w = o.alone ?? W[o.on ?? 'main'], b = S.batch([acts].flat()), next = w.state.copy()
  const changes = b.changes.map(([k, v]) => ({ key: hex(k), after: hex(v) })), before = Object.fromEntries(changes.map(c => [c.key, w.state.get(c.key)]))
  const { proof, root } = S.step(next, b.changes), heat = o.heat ?? 0, rest = o.rest ?? 0, rule = S.heatAfter(heat, rest)
  const t = {
    name, expect: o.expect ?? 'ok', shard: o.on ?? 'main', ...(o.alone ? { standalone: true } : {}), actor: P[actor],
    shard_in: { capacity: String(CAP), root: w.root, heat, rested_blocks: rest, block_time: o.born ?? T0, block_in_header_deps: o.born !== undefined },
    shard_out: { capacity: String(CAP + rule.toll), root: hex(root), heat: rule.heat },
    header_deps: o.headers ?? [], ...(o.source ? { source: { shard: o.source, root: W[o.source].root } } : {}),
    output_type: hex(ccc.bytesConcat(b.fields, proof)),
    outputs: (o.pay ?? []).map(([who, amount, tok]) => (tok ? { capacity: String(200n * CKB), lock: P[who], type: token, data: hex(S.u128(amount)) } : { capacity: String(amount), lock: P[who] })),
    proof: hex(proof),
    changes: changes.map(c => ({ key: c.key, before: before[c.key], after: c.after })),
  }
  o.break?.(t); transactions.push(t)
  if (t.expect === 'ok' && !o.alone) { w.state = next; w.root = hex(root); return true }
  return t.expect === 'ok'
}
const badge = (e, number, owner, content) => ({ id: e.id, number, content, seq: 0, owner, rules: S.rulesOf(e.terms) }), m = S.moved
const st = () => W.main.state

// events: E plain with a royalty, N bound, O open with a price and committed contents, X every power
const dna = S.commitment([C(0x61), C(0x62), C(0x63)])
const TE = { ...S.TERMS, royalty: 500 }, TN = { ...S.TERMS, bound: true }, TO = { ...S.TERMS, open: true, price: 100n * CKB, dnaRoot: dna.root }, TX = { ...S.TERMS, open: true, revocable: true, recoverable: true, mutable: true }
const cE = act.create(ID.org, C(0xa1), 6, TE, Buffer.from('{"name":"Encontro CKB Porto","date":"2026-12-21"}')), cN = act.create(ID.org, C(0xa2), 5, TN, Buffer.from('{"name":"Curso"}'))
const cO = act.create(ID.org, C(0xa3), 3, TO, Buffer.from('{"name":"Colecção aberta","pieces":3}')), cX = act.create(ID.org, C(0xa4), 9, TX, Buffer.from('{"name":"Cartão de sócio"}'), ID.press)
let E = cE.event, N = cN.event, O = cO.event, X = cX.event
tx('create four events', 'org', [cE, cN, cO, cX])
tx('create an event whose id is taken', 'org', act.create(ID.org, C(0xa1), 6, TE, Buffer.from('{}')), { expect: 21 })
tx('mutable contents that are also committed', 'org', act.create(ID.org, C(0xa5), 6, { ...TX, dnaRoot: dna.root }, Buffer.from('{}')), { expect: 32 })
tx('bound with a royalty', 'org', act.create(ID.org, C(0xa5), 6, { ...TN, royalty: 1 }, Buffer.from('{}')), { expect: 32 })

const first = act.issue(E, [[ID.ana, 1], [ZOE, 2], [PIA, 3], [ID.ana, 4]].map(([to, c]) => ({ to, content: C(c) })))
tx('issue by someone who is neither organizer nor issuer', 'ana', first, { expect: 58 })
tx('issue four badges, to a lock, a key and a passkey', 'org', first); E = { ...E, issued: 4 }
let [e1, e2, e3, e4] = [[ID.ana, 1], [ZOE, 2], [PIA, 3], [ID.ana, 4]].map(([o, c], i) => badge(E, i + 1, o, C(c)))
tx('issue past the cap', 'org', act.issue(E, [1, 2, 3].map(n => ({ to: ID.ana, content: C(n) }))), { expect: 24 })
tx('issue a bound badge', 'org', act.issue(N, [{ to: ZOE, content: C(9) }])); N = { ...N, issued: 1 }
const n1 = badge(N, 1, ZOE, C(9))
tx('a bound badge given away', 'maria', act.transfer(n1, ID.ana, await byKey('transfer', n1, S.lines.transfer(ID.ana))), { expect: 45 })
tx('its owner burns it', 'maria', act.burn(n1, await byKey('burn', n1, [])))

// transfers and texts
tx('ana gives number 1 to joao', 'ana', act.transfer(e1, ID.joao)); e1 = m(e1, ID.joao)
tx('the previous owner moves it again', 'ana', act.transfer({ ...e1, owner: ID.ana }, ID.ana), { expect: 21 })
tx('a badge given to nobody', 'joao', act.transfer(e1, ZERO), { expect: 26 })
{
  const s = await byKey('transfer', e2, S.lines.transfer(ID.ana), T0 + 3600), go = to => act.transfer(e2, to, s)
  tx('a relayer sends a signed transfer to someone else', 'maria', go(ID.maria), { expect: 37, born: T0 })
  tx('a signed transfer at the second its time ends', 'maria', go(ID.ana), { expect: 44, born: T0 + 3600 })
  tx('a signed transfer one second before its time ends, relayed', 'maria', go(ID.ana), { born: T0 + 3599 }); e2 = m(e2, ID.ana)
  tx('ana gives it back to the key', 'ana', act.transfer(e2, ZOE)); e2 = m(e2, ZOE)
  tx('the old signed transfer, replayed', 'maria', act.transfer(e2, ID.ana, s), { expect: 37, born: T0 })
  tx('a passkey registration used as a signature', 'maria', act.transfer(e3, ID.joao, byPass('transfer', e3, S.lines.transfer(ID.joao), 0, 'webauthn.create')), { expect: 43 })
  const pair = [e2, e3], text = async () => act.swap(e2, e3, await byKey('swap', e2, S.lines.swap(e3)), byPass('swap', e3, S.lines.swap(e2)))
  tx('a key and a passkey swap, relayed', 'maria', await text()); [e2, e3] = [m(pair[0], PIA), m(pair[1], ZOE)]
}
// sales
{
  const s = S.fixed(ID.maria, 200n * CKB, { only: ID.joao })
  tx('the key lists number 3 for joao only, paid to maria', 'maria', act.list(e3, s, await byKey('list', e3, S.lines.list(e3, s)))); e3 = m(e3, ZOE, s)
  const pay = (a, b) => ({ pay: [['maria', a], ['org', b]] })
  tx('someone else buys it', 'ana', act.fill(ID.ana, e3, { event: E }), { ...pay(190n * CKB, 10n * CKB), expect: 47 })
  tx('joao pays 1 shannon less', 'joao', act.fill(ID.joao, e3, { event: E }), { ...pay(190n * CKB - 1n, 10n * CKB), expect: 27 })
  tx('the royalty is 1 shannon short', 'joao', act.fill(ID.joao, e3, { event: E }), { ...pay(190n * CKB, 10n * CKB - 1n), expect: 27 })
  tx('joao buys, 5% goes to the organizer', 'joao', act.fill(ID.joao, e3, { event: E }), pay(190n * CKB, 10n * CKB)); e3 = m(e3, ID.joao)
  const f = { ...S.fixed(ID.joao, 1n), start: 1000n * CKB, end: 100n * CKB, t0: T0, t1: T0 + 900 }
  tx('joao lists it with a price that falls', 'joao', act.list(e3, f)); e3 = m(e3, ID.joao, f)
  tx('a listed badge moved as if it were not listed', 'joao', act.transfer({ ...e3, sale: undefined }, ID.ana), { expect: 21 })
  const at = T0 + 300, p = S.priceAt(f, at), part = p * 500n / 10000n, buy = act.fill(PIA, e3, { event: E })
  tx('the falling price with no header', 'maria', buy, { pay: [['joao', p - part], ['org', part]], expect: 48 })
  tx('the falling price a second too early', 'maria', buy, { pay: [['joao', p - part], ['org', part]], headers: [at - 1], expect: 27 })
  tx('maria pays the falling price and a passkey receives the badge', 'maria', buy, { pay: [['joao', p - part], ['org', part]], headers: [at] }); e3 = m(e3, PIA)
  const k = S.fixed(ID.ana, 1000n, { currency: TOKEN })
  tx('ana lists number 4 for 1000 of a token', 'ana', act.list(e4, k)); e4 = m(e4, ID.ana, k)
  tx('paid in CKB', 'joao', act.fill(ID.joao, e4, { event: E }), { pay: [['ana', 950n * CKB], ['org', 50n * CKB]], expect: 27 })
  tx('paid in the token', 'joao', act.fill(ID.joao, e4, { event: E }), { pay: [['ana', 950n, 1], ['org', 50n, 1]] }); e4 = m(e4, ID.joao)
  const q = S.fixed(ID.joao, 500n * CKB), l = act.list(e4, q), listed = m(e4, ID.joao, q)
  tx('listed and taken off in one transaction', 'joao', [l, act.unlist(listed)]); e4 = m(listed, ID.joao)
}
// claims
tx('a claim with the content of another number', 'maria', act.mint(ID.maria, O, C(0x62), dna.proofs[0], 1), { expect: 34, pay: [['org', 100n * CKB]] })
tx('a claim that does not pay', 'maria', act.mint(ID.maria, O, C(0x61), dna.proofs[0], 1), { expect: 27 })
tx('maria pays and a passkey receives number 1', 'maria', act.mint(PIA, O, C(0x61), dna.proofs[0], 1), { pay: [['org', 100n * CKB]] }); O = { ...O, issued: 1 }
tx('a claim in an event that is not open', 'maria', act.mint(ID.maria, E, ZERO, [], 1), { expect: 33 })
// issuer, powers, hand over
tx('the issuer issues two badges', 'press', act.issue(X, [{ to: ZOE, content: C(1) }, { to: ID.ana, content: C(2) }])); X = { ...X, issued: 2 }
let [x1, x2] = [badge(X, 1, ZOE, C(1)), badge(X, 2, ID.ana, C(2))]
tx('the issuer revokes', 'press', act.revoke(x2, X), { expect: 58 })
tx('the organizer revokes a badge whose event gave no such power', 'org', act.revoke(e4, E), { expect: 59 })
tx('the organizer amends a badge whose event gave no such power', 'org', act.amend(e4, ID.org, e4.content, E), { expect: 59 })
{
  const s = S.fixed(ID.ana, 300n * CKB); tx('ana lists number 2', 'ana', act.list(x2, s)); x2 = m(x2, ID.ana, s)
  tx('the organizer revokes it, listing and all', 'org', act.revoke(x2, X)); tx('it is moved after that', 'ana', act.transfer(x2, ID.joao), { expect: 21 })
  const am = act.amend(x1, ID.joao, C(7), X); tx('an amend that changes nothing', 'org', act.amend(x1, x1.owner, x1.content, X), { expect: 16 })
  tx('the organizer gives number 1 another owner and content', 'org', am); x1 = am.badge
}
{
  const g = act.handOver(X, ID.maria, ID.ana, 1)
  tx('a hand over that shows no cell of the new organizer', 'org', g, { expect: 27 })
  tx('a hand over by someone else', 'ana', g, { expect: 58, pay: [['maria', 100n * CKB]] })
  tx('the event is handed over, with another issuer', 'org', g, { pay: [['maria', 100n * CKB]] }); X = g.event
  tx('the first organizer revokes after that', 'org', act.revoke(x1, X), { expect: 58 })
  tx('the new organizer drops the issuer, no cell needed', 'maria', act.handOver(X, ID.maria, ZERO, 0)); X = { ...X, issuer: ZERO }
}
// to another shard
{
  tx('an event exported to the shard it is in', 'org', act.exportEvent(E, SHARD), { expect: 42 })
  tx('a badge exported to the shard it is in', 'joao', act.export(e1, SHARD), { expect: 42 })
  tx('the organizer exports an event', 'org', act.exportEvent(E, OTHER)); E = { ...E, gone: OTHER }
  tx('issue in an event that left', 'org', act.issue(E, [{ to: ID.ana, content: C(4) }]), { expect: 21 })
  tx('joao exports number 1', 'joao', act.export(e1, OTHER))
  tx('the passkey exports number 2, relayed', 'maria', act.export(e2, OTHER, byPass('export', e2, S.lines.export(OTHER))))
  const o = { on: 'other', source: 'main' }, pe = st().tree.proof([S.eventKey(E.id)]), pb = n => st().tree.proof([S.badgeKey(E.id, n)]), old = { ...E, gone: undefined }
  tx('someone else imports the event', 'ana', act.importEvent({ ...old, organizer: ID.ana }, SHARD, 5, pe), { ...o, expect: 49 })
  const i = act.importEvent(old, SHARD, 5, pe); tx('the organizer imports the event', 'org', i, o); const F = i.event
  tx('a badge of nobody', 'maria', act.importBadge(F, { ...e1, owner: ZERO }, [], 5, pb(1)), { ...o, expect: 26 })
  tx('number 1 imported for someone else', 'maria', act.importBadge(F, { ...e1, owner: ID.maria }, [], 5, pb(1)), { ...o, expect: 49 })
  const b = act.importBadge(F, e1, [], 5, pb(1)); tx('number 1 arrives, sent by maria', 'maria', b, o)
  tx('it arrives a second time', 'maria', b, { ...o, expect: 21 })
  tx('joao moves it in the new shard', 'joao', act.transfer(b.badge, ID.ana), { on: 'other' })
  const left = S.fixed(ID.joao, 100n * CKB)
  tx('a badge left behind is sold with the royalty of an event that left', 'joao', act.list(e4, left)); e4 = m(e4, ID.joao, left)
  tx('the event that left gets an issuer here too', 'org', act.handOver(E, ID.org, ID.press, 0)); E = { ...E, issuer: ID.press }
  tx('and bought', 'ana', act.fill(ID.ana, e4, { event: E }), { pay: [['joao', 95n * CKB], ['org', 5n * CKB]] })
}
// the last seq
{
  const last = { id: H(Buffer.from('old')), number: 1, content: C(1), seq: 4294967295, owner: ID.ana, rules: { royalty: 0 } }
  const at = () => { const w = world(); w.root = hex(S.step(w.state, [[S.badgeKey(last.id, 1), S.badgeValue(last)]]).root); return w }
  tx('a transfer at the last seq', 'ana', { fields: act.transfer(last, ID.joao).fields, changes: [[S.badgeKey(last.id, 1), S.badgeValue({ ...last, owner: ID.joao, seq: 0 })]] }, { expect: 56, alone: at() })
  tx('a burn at the last seq', 'ana', act.burn(last), { alone: at() })
}
// the cell: heat, toll, root, a cut action
const c2 = () => act.mint(ID.joao, O, C(0x62), dna.proofs[1], 1), pay = [['org', 100n * CKB]]
tx('heat 16 to 17 without the toll', 'joao', c2(), { pay, heat: 16, expect: 41, break: t => { t.shard_out.capacity = String(CAP) } })
tx('the output keeps the old heat', 'joao', c2(), { pay, heat: 3, expect: 39, break: t => { t.shard_out.heat = 3 } })
tx('heat 56 would need 41 steps', 'joao', c2(), { pay, heat: 56, expect: 40 })
tx('a wrong new root', 'joao', c2(), { pay, expect: 22, break: t => { t.shard_out.root = '0x' + '77'.repeat(32) } })
tx('an action cut short', 'joao', c2(), { pay, expect: 15, break: t => { t.output_type = t.output_type.slice(0, 82) } })
tx('heat 20 after 3 blocks of rest, no toll', 'joao', c2(), { pay, heat: 20, rest: 3 }); O = { ...O, issued: 2 }
tx('heat 16 to 17 with the toll of 200000 shannons', 'joao', act.mint(ID.joao, O, C(0x63), dna.proofs[2], 1), { pay, heat: 16 })

// ---- hashes of the entries ----
const T_ = t => ({ flags: S.termsBytes(t)[0], royalty: t.royalty, price: String(t.price), currency: hex(t.currency), dna_root: hex(t.dnaRoot) })
const E_ = e => ({ organizer: hex(e.organizer), issuer: hex(e.issuer), from: hex(e.from), max: e.max, issued: e.issued, meta: hex(e.meta), terms: T_(e.terms) })
const R_ = r => ({ flags: S.termsBytes({ ...S.TERMS, ...r })[0], royalty: r.royalty }), B_ = b => ({ owner: hex(b.owner), content: hex(b.content), seq: b.seq, rules: R_(b.rules), listing: hex(S.listing(b)) })
const sale = { payTo: ID.maria, only: ID.joao, currency: TOKEN, start: 5000n, end: 100n, t0: T0, t1: T0 + 60 }, noGone = { ...E, gone: undefined }
const tree = {
  keys: [['event'], ['badge', 1], ['badge', 4294967295]].map(([entry, number]) => ({ entry, event_id: hex(E.id), ...(number ? { number } : {}), key: hex(entry === 'event' ? S.eventKey(E.id) : S.badgeKey(E.id, number)) })),
  ids: [{ how: 'created', organizer: hex(ID.org), salt: hex(C(0xa1)), id: hex(cE.event.id) }, { how: 'imported', from: hex(SHARD), old_id: hex(E.id), id: hex(S.importedId(SHARD, E.id)) }],
  values: [
    ...[noGone, O, X].map(e => ({ entry: 'event', ...E_(e), value: hex(S.eventValue(e)) })), { entry: 'exported event', dest: hex(OTHER), ...E_(noGone), value: hex(S.exportedEvent(OTHER, noGone)) },
    ...[e1, e3, x1, n1, e4].map(b => ({ entry: 'badge', ...B_(b), value: hex(S.badgeValue(b)) })), { entry: 'exported badge', dest: hex(OTHER), ...B_(e1), value: hex(S.exportedBadge(OTHER, e1)) },
    { entry: 'burned badge', value: hex(S.BURNED) }, { entry: 'revoked badge', value: hex(S.REVOKED) },
    { entry: 'sale', pay_to: hex(sale.payTo), only: hex(sale.only), currency: hex(sale.currency), start: '5000', end: '100', t0: sale.t0, t1: sale.t1, value: hex(H(S.saleBytes(sale))) },
  ],
  owners: [{ alg: 0, public_key: key0.publicKey, key_hash: hex(PKH0), owner: hex(ZOE) }, { alg: 1, public_key: hex(PUB1), key_hash: hex(PKH1), owner: hex(PIA) }],
  commitment: { contents: [0x61, 0x62, 0x63].map(n => hex(C(n))), root: hex(dna.root), proofs: dna.proofs.map(p => p.map(hex)) },
  prices: [T0 - 1, T0, T0 + 1, T0 + 7, T0 + 59, T0 + 60, T0 + 61].map(t => ({ start: '5000', end: '100', t0: T0, t1: T0 + 60, time: t, price: String(S.priceAt(sale, t)) })),
}
mkdirSync(here('../../vectors'), { recursive: true })
writeFileSync(here('../../vectors/shard-v3.json'), JSON.stringify({
  about: 'Test vectors of SPEC.md (version 3). Numbers that do not fit a double are decimal strings. The keys below are test keys. A cell dep of the other shard, when there is one, is at index 5.',
  scripts: { type, other_type: other, guard, shard_type_hash: hex(SHARD), other_type_hash: hex(OTHER), any_lock: 'actors, payees and the token use a script that accepts everything (ckb-always-success-script 0.0.1, data hash ' + ANY + ')' },
  tree, texts, signatures, transactions,
}, null, 1) + '\n')
console.log(transactions.length, 'transactions,', transactions.filter(t => t.expect !== 'ok').length, 'refused,', signatures.length, 'signatures')
