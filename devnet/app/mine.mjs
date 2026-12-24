// The person's own badges and what can be done with them. A badge of a passkey moves with a signed
// text that a bot sends; a badge of the wallet moves with a transaction the wallet signs. While the
// server runs without SEND, neither path sends: the wallet is not even asked to.
import { $, api, art, ckb, esc, given, nf, powers, short, tile } from './ui.mjs'
import { alive, forSale, ghost, mints, openOnes } from './views.mjs'
import { CANCELLED, busy, going, kept, onChange, say, show, start, waiting } from './progress.mjs'

const q = new URLSearchParams(location.search)
const near = /^(localhost|127\.0\.0\.1|192\.168\.[\d.]+)$/.test(location.hostname), testKey = near && q.get('key'), testPasskey = near && q.get('passkey') // automated tests only
let ccc = null, client = null, signer = null, me = null, myLock = null, pk = null, pub = null, S = given('state'), coming = false, linking = null, uses = 0, held = [], can = true // can: this site knows how to ask the connected account to sign
const pause = ms => new Promise(k => setTimeout(k, ms))
const mineIs = o => o && (o === pk || held.includes(o)), ev = id => S.events.find(e => e.id === id)


const HINT = $('mineHint').textContent
/** How many stickers this browser showed last time: their places wait while the wallet comes back. */
const HAD = 'sorus:had', hadBefore = () => { try { return Math.min(6, Number(localStorage.getItem(HAD)) || 0) } catch { return 0 } }
async function refresh() { S = await api('/api/state'); render(); return S }
function render() {
  const live = alive(S), b = (a, k, t, cls = ' g') => `<button class="btn${cls}" type="button" data-a="${a}" data-k="${k.id}:${k.number}"${going(`${k.id}:${k.number}`) ? ' disabled' : ''}>${t}</button>`
  const mine = live.filter(x => mineIs(x.owner)), market = live.filter(x => x.listing && !mineIs(x.owner) && (!x.listing.only || mineIs(x.listing.only))), open = openOnes(S)
  if (!me) $('mineHint').textContent = S.bots.on ? HINT : 'Connect your wallet to see the stickers you own, buy one, or mint the next one yourself.'; else $('mineHint').textContent = mine.length ? `You have ${mine.length === 1 ? 'one sticker' : `${mine.length} stickers`}. Touch one to see its proof.` : S.bots.on ? 'You have none yet. Ask the organizer for one, it is free.' : 'You have none yet.'
  if (me && !can) $('mineHint').textContent += ' This site cannot ask this account to sign yet, so it cannot sell, burn, buy or mint here.'
  $('mine').innerHTML = mine.map(x => tile(x, ev(x.id), (x.owner === pk ? 'owned by your passkey, moves with 0 CKB' : 'owned by your wallet, moving it costs a small network fee') + (x.rules.bound ? '<br>cannot change owner' : '') + powers(x.rules) + (x.listing ? `<br><span class="tag">for sale at ${ckb(x.listing.price)} test CKB</span>${S.bots.on && !botPays(x) ? `<br>our demo bot buys up to ${ckb(S.bots.most)} CKB, so this one waits for a person` : ''}` : '') + soon(x),
    (x.owner === pk ? !S.bots.on : !can) ? '' : x.rules.bound ? b('burn', x, 'Burn') : x.listing ? b('unlist', x, 'Take off sale') + (S.bots.on && botPays(x) ? b('botbuy', x, 'Ask our bot to buy it') : '') : b('list', x, 'Sell', '') + b('give', x, 'Give') + b('burn', x, 'Burn'))).join('') + Array.from({ length: waiting('new') }, () => '<div class="slot soon"><b>?</b><span>on its way</span></div>').join('') + Array.from({ length: Math.max(0, 6 - mine.length - waiting('new')) }, () => '<div class="slot" aria-hidden="true"><b>?</b></div>').join('')
  const had = me ? 0 : coming ? hadBefore() : 0; if (had) { $('mine').innerHTML = ghost(had) + '<div class="slot" aria-hidden="true"><b>?</b></div>'.repeat(Math.max(0, 6 - had)); $('mineHint').textContent = 'Looking for your stickers…' } else if (me) try { localStorage.setItem(HAD, mine.length) } catch {}
  $('market').innerHTML = forSale(S, market, { me: !!me, can, soon, off: x => going(`${x.id}:${x.number}`) })
  $('open').hidden = !open.length
  $('mints').innerHTML = mints(open, { me: !!me, can })
  $('dry').hidden = S.send; $('askIssue').hidden = !me || !S.bots.on; $('askOffer').hidden = !S.bots.on; $('noWallet').hidden = !!me || coming
}
const botPays = x => BigInt(x.listing.price) <= BigInt(S.bots.most)
/** What is happening to a sticker now, on the sticker itself. */
const soon = x => { const j = going(`${x.id}:${x.number}`); return j ? `<br><span class="tag soon">${esc(j.doing)}…</span>` : '' }
onChange(() => S && render())
/** What the connected owner holds of collections made elsewhere: named by number, since anyone can give one any name. */
async function others() {
  const o = $('others'), who = [...new Set([pk, ...held])].filter(Boolean); o.hidden = true; if (!who.length) return
  const r = await api('/api/others?owner=' + who.join(',')); if (!r.count || !me) return
  o.innerHTML = `You also own ${r.count === 1 ? 'one sticker' : `${nf(r.count)} stickers`} of collections this site did not make: ${r.some.map(b => `<a href="/b/${b.slug}/${b.number}">no. ${nf(b.number)} of ${b.slug}</a>`).join(', ')}${r.count > r.some.length ? ', and more' : ''}.`; o.hidden = false
}
/** Asks before an action: a question, an answer to type, or both. check(text) gives what it means, or throws what is wrong. */
function ask({ title, text = '', label, value = '', mode = 'text', yes, no = 'Cancel', note = () => '', check = x => x, bot }) {
  return new Promise(done => {
    const d = $('dlg'), i = $('di'), n = $('dn'), hint = () => { n.className = ''; n.textContent = note(i.value) }; let out = null
    $('dt').textContent = title; $('dp').textContent = text; $('dl').hidden = !label; $('dl').firstElementChild.textContent = label ?? ''; i.value = value; i.inputMode = mode; i.placeholder = mode === 'text' ? 'ckt1…' : ''; $('dy').textContent = yes; $('dx').textContent = no; $('db').hidden = !bot; hint()
    i.oninput = hint; $('dx').onclick = () => d.close(); $('db').onclick = () => { out = { bot: true }; d.close() }
    $('df').onsubmit = async e => { e.preventDefault(); const y = $('dy'); if (y.ariaBusy) return; y.ariaBusy = 'true'; try { out = { value: await check(i.value.trim()) }; d.close() } catch (e) { n.className = 'bad'; n.textContent = e.message } y.ariaBusy = null }
    d.onclick = e => { if (e.target === d) d.close() }; d.onclose = () => done(out); d.showModal(); if (label) i.focus()
  })
}
const LEAST = 70 // a payment is a cell, and a cell of the usual wallets holds at least 61 to 65 CKB
const shannons = t => { const m = /^(\d{1,9})(?:[.,](\d{1,8}))?$/.exec(t); return m ? BigInt(m[1]) * 100000000n + BigInt((m[2] ?? '').padEnd(8, '0')) : null }
const askPrice = (x, e) => ask({ title: `Sell no. ${x.number} of ${e.name}`, text: 'It stays yours until somebody pays. Test coins, no real money.', label: 'Price in test CKB', value: '100', mode: 'decimal', yes: 'Put on sale',
  note: t => { const p = shannons(t); return [p && e.royalty && `You receive ${ckb(p - p * BigInt(e.royalty) / 10000n)}. The creator gets ${nf(e.royalty / 100)}%.`, S.bots.on && (p > BigInt(S.bots.most) ? `Our demo bot buys only up to ${ckb(S.bots.most)} CKB. At this price you wait for a person to buy it.` : `Our demo bot can buy it, up to ${ckb(S.bots.most)} CKB.`)].filter(Boolean).join(' ') },
  check: t => { const p = shannons(t); if (p === null) throw new Error('Write a number, like 100'); if (p < BigInt(LEAST) * 100000000n) throw new Error(`At least ${LEAST}: a smaller payment does not fit in a cell of CKB`); return String(p) } })
const askWho = (x, e) => ask({ title: `Give no. ${x.number} of ${e.name}`, text: 'To whom? Ask for the CKB testnet address of their wallet. You cannot take it back.', label: 'Address', yes: 'Give it', bot: S.bots.on, check: async t => {
  await lib; let a; try { a = await ccc.Address.fromString(t, client) } catch { throw new Error(/^ckb1/.test(t) ? 'This is a mainnet address. Here they start with ckt1' : 'This is not a CKB testnet address. They start with ckt1') }
  const to = a.script.hash(); if (mineIs(to)) throw new Error('This is your own address'); return { to, address: t } } })
const askBurn = (x, e) => ask({ title: `Destroy no. ${x.number} of ${e.name}?`, text: 'It ends for ever. Nobody can bring it back, not even the organizer.', yes: 'Destroy it', no: 'Keep it' })
const TURN = /changing the album|site is busy|lost its place|RBF|\bDead\b|Unknown\(OutPoint|TransactionFailedToResolve/i // somebody used the cell first
const BLOCKED = /allow pop-?ups|was not opened|popup.*block|block.*popup/i, LOST = /Failed to fetch|NetworkError|Load failed|timed? ?out|in time|did not answer/i
/** An error in plain words: what happened, and whether anything was sent. */
function plain(m, at) {
  if (BLOCKED.test(m)) return 'The browser did not let the wallet open its window. Allow windows for this site and try again. Nothing was sent.'
  if (/Insufficient CKB/i.test(m)) return 'Your wallet needs about 62 test CKB in it for this. Almost all of it stays yours. Nothing was sent. <a href="https://faucet.nervos.org" target="_blank" rel="noopener">Get some for free</a>'
  if (LOST.test(m)) return at === 'approve' ? 'The wallet did not answer in time. Nothing was sent.' : at === 'send' ? 'The connection failed while it was being sent, so it may have arrived. Look at your stickers here before you do it again.' : 'The connection failed. Nothing was sent.'
  if (!/PoolRejected|error code/i.test(m) && /reject|refus|cancel|denied|declin|clos|abort|not allowed/i.test(m)) return 'The wallet did not sign, so nothing was sent.'
  if (/not listed|no such badge/.test(m)) return 'It was sold, moved or destroyed a moment ago. Nothing was sent.'
  m = m.replace(/^./, c => c.toUpperCase()); return esc(m.slice(0, 220)) + (/[.!?]$/.test(m.slice(0, 220)) ? '' : '.') + ' Nothing was sent.'
}
/** Prepares the transaction. When somebody else is using the cell, waits for the turn. */
async function turn(j, make) {
  for (let i = 0; ; i++) try { const b = await make(); if (!i) return b; await j.tap('It is your turn', 'The wallet opens after this.', 'Go on'); j.step('prepare'); i = -1 } catch (e) {
    if (!TURN.test(e.message) || i > 45) throw e; j.step('prepare', 'Waiting for your turn', 'Another change to the album is going into a block. Yours goes next.'); await pause(4000)
  }
}
/** Follows what was sent until it is in a block, with the page free. */
async function watch(j, retry = null) {
  let gone = 0, is = 'waiting'
  while (Date.now() - j.since < 30 * 60000 && gone < 6) { await pause(3000); is = await api('/api/tx?h=' + j.tx).then(x => x.is, () => 'waiting'); if (is === 'done') break; gone = is === 'gone' ? gone + 1 : 0 }
  await refresh().catch(() => {}); others().catch(() => {})
  if (is === 'done') j.end('ok', `${esc(j.what)}: done.`); else if (gone) j.end('err', `${esc(j.what)}: not done. Somebody else got there first, and nothing changed.`, retry); else j.end('info', `${esc(j.what)}: sent, but not in a block after half an hour.`)
}
const SIGNED = ['prepare', 'approve', 'send', 'confirm'], ASKED = ['send', 'confirm']
/** One action, from the press to the block. `o` says what it touches: { key, kind, doing, picture, steps }. */
async function run(what, fn, o = {}) {
  const j = start({ what, steps: SIGNED, ...o }), retry = () => run(what, fn, o); if (!j) return
  try {
    let r
    for (;;) try { r = await Promise.race([fn(j), j.stopped]); break } catch (e) { if (!TURN.test(String(e.message))) throw e; await j.tap('Somebody else got there first', 'Nothing was sent. You can try again now.', 'Try again'); await refresh(); j.step(j.steps[0]) }
    if (r?.dry) j.end('ok', `${esc(what)}: simulated. ${r.cycles ? `A CKB node ran both scripts and accepted it. It would cost ${(Number(r.fee) / 1e8).toLocaleString('en', { maximumFractionDigits: 6 })} CKB.` : 'The proof is ready, and the wallet was not called.'} Nothing was sent.`)
    else { j.is(r); j.sent(); await watch(j, retry) }
  } catch (e) {
    const m = String(e.message || e); if (m === CANCELLED) return j.end('info', `${esc(what)}: cancelled. Nothing was sent.`)
    const unsure = j.at === 'send' && LOST.test(m); j.end('err', plain(m, j.at), unsure || /not listed|no such badge|one person today|come back tomorrow|try again tomorrow|or tomorrow|only up to|enough for sale/.test(m) ? null : retry); refresh().catch(() => {})
  }
}

// a badge of the passkey: it signs a readable text, a bot sends it and pays the fee
const b64u = b => btoa(String.fromCharCode(...b)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
async function passkeySign(text) {
  if (testPasskey) { // what a browser returns for a WebAuthn assertion, built by hand
    const { p256 } = await import('https://esm.sh/@noble/curves@2.5.1/nist.js'), sha = async b => new Uint8Array(await crypto.subtle.digest('SHA-256', b)), te = new TextEncoder()
    const authData = ccc.bytesConcat(await sha(te.encode('test')), [5], [0, 0, 0, 1]), clientData = te.encode(JSON.stringify({ type: 'webauthn.get', challenge: b64u(te.encode(text)), origin: location.origin, crossOrigin: false }))
    return { publicKey: pub, message: ccc.hexFrom(ccc.bytesConcat(authData, clientData)), signature: ccc.hexFrom(p256.sign(await sha(ccc.bytesConcat(authData, await sha(clientData))), ccc.bytesFrom(testPasskey), { prehash: false })) }
  }
  const r = JSON.parse((await signer.signMessage(text)).signature); return { publicKey: pub, message: r.message, signature: r.signature }
}
async function signed(j, kind, p) {
  j.step('prepare'); const { text, until } = await api('/api/text', { kind, ...p }); j.step('approve', null, 'It shows the words of what you do. Nothing changes until you approve.')
  const passkey = await passkeySign(text); j.step('send'); return (await api('/api/relay', { kind, ...p, until, passkey })).tx
}
const arrived = async h => { for (let i = 0; i < 2; i++) { await pause(1500); const is = await api('/api/tx?h=' + h).then(x => x.is, () => 'waiting'); if (is !== 'gone') return true } return false }
// a badge of the wallet: the wallet signs a transaction, the server only prepares the proof
async function walletTx(j, kind, p) {
  j.step('prepare'); if (signer.signs && !await signer.signs()) throw new Error('this account can own and receive stickers here, but this site cannot ask it to sign yet')
  const [b, rate] = await Promise.all([turn(j, () => api('/api/build', { kind, me, ...p })), client.getFeeRate(), signer.warm?.().catch(() => {})]); if (!S.send) return { dry: true }
  const tx = ccc.Transaction.from({ inputs: [{ ...b.input, since: BigInt(b.since) }], outputs: [{ ...b.output, capacity: BigInt(b.output.capacity) }], outputsData: [b.data], headerDeps: b.headers })
  for (const p of b.pay) tx.addOutput({ lock: p.lock, capacity: BigInt(p.amount) })
  tx.addCellDeps(...b.deps); tx.setWitnessArgsAt(0, ccc.WitnessArgs.from({ outputType: b.action })); await tx.completeFeeBy(signer, rate)
  // a gift: the wallet is told whose address it is, and checks it against the transaction
  const sign = () => signer.signTransaction(tx); j.step('approve'); const done = await (kind === 'transfer' && p.address && signer.withRecipient ? signer.withRecipient(p.address, sign) : sign())
  // its hash is known before it leaves. The answer may get lost, or come from a second node that has it already, so an error is checked
  j.step('send'); const h = done.hash(); j.is(h); try { await signer.client.sendTransaction(done) } catch (e) { if (!LOST.test(e.message) && !await arrived(h)) { j.isNot(); throw e } await signer.client.cache.markTransactions(done) } return h
}
const act = (j, kind, p) => (p.number && S.badges.find(b => b.id === p.id && b.number === p.number)?.owner === pk ? signed(j, kind, p) : walletTx(j, kind, p)), bot = (j, p, line) => { j.step('send', 'Asking the bot', line); return api('/api/bot', p).then(r => r.tx) }

// CCC's window lists the wallets and opens the one that is picked; it also remembers it for next time
let win = null
const lib = import('/lib/wallets.js').then(m => { ccc = m.ccc; client = new ccc.ClientPublicTestnet(); if (!testKey) win = m.wallets({ name: 'Sorus', icon: location.origin + '/cellula-wallet.svg', onSigner: use, onPick: pick, onShut: () => linking?.away && linking.quiet() }); return m })
lib.catch(() => {}) // ready before the tap, or the browser blocks the wallet's window
const LINK = ['open', 'approve', 'read']
async function connect() {
  const j = start({ what: 'Connect your wallet', steps: LINK }); if (!j) return; linking = j; j.stopped.catch(e => unlinked(j, e))
  try {
    await Promise.race([lib, j.stopped]); if (S?.rpc) client = new ccc.ClientPublicTestnet({ url: S.rpc, fallbacks: [], scripts: { ...client.scripts, Secp256k1Blake160: S.secp } })
    if (testKey) { const s = new ccc.SignerCkbPrivateKey(client, testKey); j.step('approve'); await s.connect(); j.step('read'); await use(s, '') } else { j.aside(); win.open() }
  } catch (e) { unlinked(j, e, () => location.reload()) }
}
/** A wallet was picked in the list: the list goes away, and the panel says what to do in that wallet. */
async function pick(name, ask, is) {
  const j = linking && !linking.over ? linking : null; if (!j) return ask()
  try {
    j.step('approve', `Approve it in ${name}`, 'It asks if this site may see your address. It pays nothing and sends nothing.'); await Promise.race([ask(), j.stopped])
    if (!await is()) throw new Error('not here'); j.step('read')
  } catch (e) { unlinked(j, e, connect, name); throw e }
}
function unlinked(j, e, retry, name = 'The wallet') {
  const m = String(e.message || e); if (j.over) return
  if (m === CANCELLED) { j.end('info', 'Not connected. You can connect whenever you want.'); uses++; win?.disconnect(); return }
  j.end('err', m === 'not here' ? `${esc(name)} is not in this browser yet, so its own page was opened. Install it, or pick another wallet.` : BLOCKED.test(m) ? 'The browser did not let the wallet open its window. Allow windows for this site and try again.' : LOST.test(m) ? 'The connection failed, or the wallet took too long to answer.' : /reject|refus|cancel|denied|declin|clos|abort/i.test(m) ? 'The wallet was closed, or it said no.' : esc(m.slice(0, 200)), retry)
}
/** The wallet that is connected now, or none. */
async function use(s, wallet) {
  const turn = ++uses, j = linking && !linking.over && !linking.away ? linking : null; signer = s ?? null; me = myLock = pk = pub = null; held = []; can = true;
  try {
    if (signer) {
      const a = await signer.getRecommendedAddressObj(), all = (await signer.getAddressObjs()).map(x => x.script.hash()); let key = null
      if (testPasskey) { const { p256 } = await import('https://esm.sh/@noble/curves@2.5.1/nist.js'); key = ccc.hexFrom(p256.getPublicKey(ccc.bytesFrom(testPasskey), false).slice(1)) }
      else if (signer.type === ccc.SignerType.CKB && signer.signType === ccc.SignerSignType.JoyId) { const k = (JSON.parse(await signer.getIdentity()).publicKey || '').replace(/^0x/, ''); if (k.length === 128) key = '0x' + k }
      const ready = !signer.signs || await signer.signs(), owner = key ? (await api('/api/owner?pub=' + key)).owner : null; if (turn !== uses) return
      held = all; can = ready; me = a.script.hash(); myLock = { codeHash: a.script.codeHash, hashType: a.script.hashType, args: a.script.args }; pub = key; pk = owner
      $('addr').firstElementChild.textContent = `${wallet || 'Connected'}: ${short(a.toString())}`
      if (ready) signer.warm?.().catch(() => {}) // so the wallet opens soon after a tap
      j?.quiet(); if (j) say(`Connected. What you ask for will belong to your ${pk ? 'passkey' : 'wallet'}.`, 'ok')
    }
  } catch (e) { if (turn !== uses) return; signer = null; if (j) unlinked(j, e, connect); else say('Your wallet could not be read. Connect it again.', 'err') }
  document.body.dataset.pk = pk || ''; document.body.dataset.me = me || ''; soonIn(false); $('connect').hidden = !!me; $('addr').hidden = !me; if (S) render(); others().catch(() => {})
}
/** A wallet of the last visit comes back by itself: the button says so meanwhile. */
function soonIn(on) { coming = on; const b = $('connect'); b.ariaBusy = on ? 'true' : null; b.textContent = on ? 'Connecting again' : 'Connect wallet' }
if (!testKey) try { if (JSON.parse(localStorage.getItem('ccc-connection-info') ?? '{}').walletName) { soonIn(true); setTimeout(() => { if (!coming) return; soonIn(false); if (S) render() }, 12000) } } catch {}
$('connect').onclick = connect; $('leave').onclick = () => (win ? win.disconnect() : use(null))
$('askIssue').onclick = () => run('Ask for a sticker', j => bot(j, { do: 'issue', to: pk || me }, 'The organizer issues it to you.'), { kind: 'new', steps: ASKED }); $('askOffer').onclick = () => run('The organizer puts one on sale', j => bot(j, { do: 'offer' }, 'The organizer issues one and puts it on sale.'), { steps: ASKED })
document.body.addEventListener('click', async e => {
  const m = e.target.closest('[data-mint]'); if (m) return !me ? connect() : run(`Mint one of ${ev(m.dataset.mint).name}`, j => act(j, 'mint', { id: m.dataset.mint }), { kind: 'new' }); const t = e.target.closest('[data-a]'); if (!t) return; if (!me) return connect(); const [id, n] = t.dataset.k.split(':'), number = +n, a = t.dataset.a, x = S.badges.find(b => b.id === id && b.number === number), v = ev(id); if (busy() || going(t.dataset.k)) return
  const name = `no. ${number} of ${v.name}`, o = doing => ({ key: t.dataset.k, doing, picture: art({ ...x, name: v.name }) })
  if (a === 'list') { const r = await askPrice(x, v); if (r) run(`Sell ${name}`, j => act(j, 'list', { id, number, price: r.value, payTo: me, payLock: myLock }), o('going on sale')) }
  if (a === 'unlist') run(`Take off sale ${name}`, j => act(j, 'unlist', { id, number }), o('coming off sale'))
  if (a === 'give') { const r = await askWho(x, v), to = r?.bot ? { to: S.bots.buyer, address: S.bots.buyerAddress } : r?.value; if (r) run(`Give ${name}`, j => act(j, 'transfer', { id, number, ...to }), o('being given')) }
  if (a === 'burn' && await askBurn(x, v)) run(`Destroy ${name}`, j => act(j, 'burn', { id, number }), o('being destroyed'))
  if (a === 'fill') run(`Buy ${name}`, j => act(j, 'fill', { id, number }), { ...o('being bought'), kind: 'new' }); if (a === 'botbuy') run(`Our bot buys ${name}`, j => bot(j, { do: 'buy', id, number, payLock: myLock }, 'It pays you in the same transaction.'), { ...o('being bought'), steps: ASKED })
})
if (!S) say('Reading the chain…', 'keep')
;(S ? Promise.resolve(given('old') && refresh().catch(() => {})) : refresh()).then(() => { say(''); document.body.dataset.ready = 1; for (const j of kept()) watch(j); render(); show() }, e => { say('Our site cannot read the chain now. Your stickers are on the chain and are not affected.<button type="button" id="reload">Try again</button>', 'err keep'); $('reload').onclick = () => location.reload() })
