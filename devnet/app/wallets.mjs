// The wallets a person can connect: the Cellula wallet, then CCC's list. The server bundles this
// file with esbuild and serves it as /lib/wallets.js, so nothing here comes from another site.
import { ccc } from '@ckb-ccc/connector'
import { CellulaWalletSigner, walletLockKind } from 'cellula-sdk'

export { ccc }
export const CELLULA = 'Cellula Wallet', PLACE = { wallet: 'https://app.testnet.cellula.id' }
/** Takes whatever addresses the wallet answers with: a badge can belong to any lock, so an account the
 *  sdk does not know yet can still own and receive. Only signing needs the sdk to know it. */
class Wallet extends CellulaWalletSigner {
  async connect() {
    const a = await this.ask({ kind: 'connect' }); if (a.kind !== 'linked' || !a.addresses?.length) throw new Error('the wallet did not connect')
    for (const x of a.addresses) await ccc.Address.fromString(x, this.client)
    localStorage.setItem('cells:wallet-link:v1', JSON.stringify(a.addresses)); if (!this.addresses) throw new Error('this browser does not keep the connection')
  }
  /** What preparing a transaction adds for this account (its code, its settings, the room its signature
   *  takes) is read once and kept: CCC prepares it again at every step, and each time the sdk reads all
   *  of it from the chain. warm() reads it ahead of the tap, and looks again that every cell is still live. */
  kept = null
  warm() { return this.warming ??= this.look().finally(() => { this.warming = null }) }
  async look() {
    const lock = await this.only(), k = this.kept; if (!lock) return
    if (k?.of === lock.hash()) {
      if (Date.now() - k.at < 10000) return
      if ((await Promise.all(k.deps.map(d => this.client.getCellLiveNoCache(d.outPoint, false)))).every(Boolean)) { k.at = Date.now(); return }
    }
    this.kept = null
    for await (const c of this.client.findCellsOnChain({ script: lock, scriptType: 'lock', scriptSearchMode: 'exact', filter: { scriptLenRange: [0, 1], outputDataLenRange: [0, 1] } }, 'desc', 1)) {
      await this.prepareTransaction(ccc.Transaction.from({ inputs: [{ previousOutput: c.outPoint, cellOutput: c.cellOutput, outputData: c.outputData }] })); return
    }
  }
  async only() { const a = await this.getAddressObjs(); return a.length === 1 ? a[0].script : null }
  async prepareTransaction(like) {
    const tx = ccc.Transaction.from(like), lock = await this.only(), at = lock ? await tx.findInputIndexByLock(lock, this.client) : undefined
    if (at === undefined) return super.prepareTransaction(tx)
    if (this.kept?.of !== lock.hash()) {
      const had = tx.cellDeps.map(d => ccc.hexFrom(d.toBytes())), out = await super.prepareTransaction(tx), room = out.getWitnessArgsAt(at)?.lock
      if (room) this.kept = { of: lock.hash(), at: Date.now(), room: ccc.bytesFrom(room).length, deps: out.cellDeps.filter(d => !had.includes(ccc.hexFrom(d.toBytes()))) }
      return out
    }
    tx.addCellDeps(...this.kept.deps); await tx.prepareSighashAllWitness(lock, this.kept.room, this.client)
    while (tx.witnesses.length < tx.inputs.length) tx.witnesses.push('0x')
    return tx
  }
  /** The sdk of a test build may know more accounts than the published one, and says so by preparing them. */
  async signs() { return (await this.getAddressObjs()).some(a => walletLockKind(a.script)) }
}
class Signers extends ccc.SignersController {
  constructor(pick) { super(); this.pick = pick }
  async addRealSigners(at) {
    await this.addSigner(CELLULA, location.origin + '/cellula-wallet.svg', { name: 'CKB', signer: new Wallet(at.client, PLACE) }, at)
    await super.addRealSigners(at)
  }
  /** One way in for each wallet: its CKB account where it has one, or else its EVM one. The rest of
   *  the list (nine lines for JoyID) asks a person about chains this site does not use. */
  async addSigner(wallet, icon, signer, at) {
    const only = { [CELLULA]: 'CKB', 'JoyID Passkey': 'CKB', 'UTXO Global Wallet': 'CKB', 'Rei Wallet': 'CKB', 'OKX Wallet': 'EVM' }[wallet]
    if (only && signer.name !== only) return
    const s = signer.signer; if (!s.asked) { const ask = s.connect.bind(s); s.asked = true; s.connect = () => this.pick(wallet, ask, () => s.isConnected()) }
    await super.addSigner(wallet, icon, signer, at)
  }
}
/** Puts CCC's window on the page, closed. onSigner(signer, walletName) runs at each connection and,
 *  with nothing, when the person disconnects. onPick(walletName, ask, isConnected) runs when a wallet is
 *  picked, with the list out of the way, and calls ask() itself. onShut() runs when the list closes. */
export function wallets({ name, icon, onSigner, onPick, onShut }) {
  const el = document.createElement('ccc-connector'), shut = () => { el.style.display = 'none' }
  const pick = async (...a) => { shut(); try { await onPick(...a) } catch (e) { setTimeout(() => el.backToHome()); throw e } }
  Object.assign(el, { name, icon, hideKhie: true, signersController: new Signers(pick), client: new ccc.ClientPublicTestnet() })
  for (const [k, v] of Object.entries({ '--background': '#fff', '--divider': '#14110f1f', '--btn-primary': '#f1eee9', '--btn-primary-hover': '#ffd21f', '--btn-secondary': '#e4dfd8', '--btn-secondary-hover': '#d8d1c7', '--btn-color': 'currentColor', '--btn-color-hover': 'currentColor', '--icon-primary': '#14110f', '--icon-secondary': '#5d5650', '--tip-color': '#5d5650', '--tip-color-hover': '#14110f', color: '#14110f', zIndex: 99, fontFamily: 'inherit' })) k.startsWith('--') ? el.style.setProperty(k, v) : (el.style[k] = v)
  let owner; shut()
  el.addEventListener('close', () => { shut(); onShut() })
  el.addEventListener('select-client', e => { el.client = e.client })
  el.addEventListener('connection', e => { const old = owner; owner = e.connectionOwner; if (old !== owner) old?.dispose?.().catch(() => {}); const c = owner?.value; onSigner(c?.signerInfo.signer, c?.wallet.name) })
  document.body.append(el)
  return { open: () => { el.style.display = ''; el.requestUpdate() }, close: shut, disconnect: () => el.disconnect() }
}
