import type { ccc } from '@ckb-ccc/core'

/** An address, a lock script, or the 32 bytes that passkeyOwner() and keyOwner() give. */
export type Owner = string | ccc.ScriptLike
export type Rules = {
  /** It stays with its owner: it can be burned, and not given or sold. */
  bound: boolean
  /** The organizer can cancel it, move it to another owner, or change its content. */
  revocable: boolean; recoverable: boolean; mutable: boolean
  /** The organizer's part of each sale, in hundredths of a percent. */
  royalty: number
}
export type Collection = {
  id: ccc.Hex
  /** As its organizer wrote it, without hidden characters. Two collections can have one name: tell them apart by `id` and `organizer`. */
  name: string
  about: Record<string, unknown>
  organizer: ccc.Hex
  /** Who else may issue, when the organizer named somebody. */
  issuer: ccc.Hex | null
  max: number; issued: number
  rules: Rules & { open: boolean; price: bigint }
  /** The shard it moved to, if it did. */
  movedTo: ccc.Hex | null
}
/** Only 'live' is good. An owner can burn a badge, or export it to another shard, whatever its rules. */
export type State = 'live' | 'burned' | 'revoked' | 'exported'
export type Badge = {
  /** The id of its collection. */
  collection: ccc.Hex
  number: number
  owner: ccc.Hex
  /** 32 bytes the badge stands for: the hash of its picture, or of anything else. Zero when it has none. */
  content: ccc.Hex
  /** How many times it changed. */
  changes: number
  rules: Rules
  state: State
  movedTo: ccc.Hex | null
  sale: { price: string; falls: boolean; currency: string; only: ccc.Hex | null } | null
}
/** Plain JSON. Give it to anyone, and they check it with verify(). */
export type Proof = { badge: Record<string, unknown>; collection: Record<string, unknown>; proof: ccc.Hex; root: ccc.Hex }
/** A badge that was burned or revoked leaves only that on the chain, so its last owner is not proven. */
export type Proven = { badge: (Badge & { state: 'live' | 'exported' }) | { collection: ccc.Hex; number: number; state: 'burned' | 'revoked' }; collection: Collection }
/** `fee` and `toll` in shannons. A toll is paid to a crowded shard's cell, and is zero in quiet times. */
export type Built<T> = T & { tx: ccc.Transaction; fee: bigint; toll: bigint }
export interface Draft<T = object> {
  /** The transaction, unsigned. */
  build(): Promise<Built<T>>
  /** Signs it and has a node run the scripts. Sends nothing. */
  check(): Promise<Built<T> & { cycles: bigint }>
  /** Signs, sends, and waits for a block. It waits for its turn when others use the shard. */
  send(options?: {
    /** Seconds to wait before giving up. 300. */
    timeout?: number
    /** The most toll to pay, in CKB. 1. */
    maxToll?: string | number
    /** Called when a node took it, before the block. It can be called again if somebody else went first. */
    onSent?: (hash: ccc.Hex) => void
  }): Promise<Built<T> & { hash: ccc.Hex }>
}
/** 'signer': the wallet did not sign. 'node': the node did not answer, or answered something else. */
export type ErrorCode = 'input' | 'funds' | 'not-found' | 'not-live' | 'not-owner' | 'not-allowed' | 'not-for-sale' | 'bound' | 'price' | 'exists' | 'full' | 'toll' | 'busy' | 'pending' | 'script' | 'signer' | 'outdated' | 'node'
export declare class SorusError extends Error {
  code: ErrorCode
  /** With 'pending': the transaction that was sent. */
  hash?: ccc.Hex
  /** With 'script': the number in section 14 of SPEC.md. */
  script?: number
  /** With 'toll': what it asks, in shannons. */
  toll?: bigint
  /** From ask(), when no reader could be used. */
  readers?: Reader[]
}
export type Picture = { type: 'image/png' | 'image/jpeg' | 'image/webp' | 'image/avif' | 'image/gif'; data: ccc.BytesLike }
/** Who gets a badge, and what that badge has of its own. */
export type To = Owner | { to: Owner; picture?: Picture; content?: ccc.BytesLike }
export type Issued = { collection: ccc.Hex; numbers: number[] }
export type TextRequest = {
  kind: 'give' | 'sell' | 'unlist' | 'burn' | 'swap'; collection: ccc.Hex; number: number
  /** How many times the badge had changed: the text is good only while that is so. */
  changes: number
  /** The shard the text is for. */
  shard: ccc.Hex
  /** Of a swap: the badge that is wanted. */
  for?: { collection: ccc.Hex; number: number; changes: number }
  to?: ccc.Hex; price?: string; payTo?: { codeHash: ccc.Hex; hashType: string; args: ccc.Hex }; only?: ccc.Hex
  /** In seconds, or 0 for no limit. */
  until: number; text: string
}
/** A passkey answers with `message` (authenticator data then client data); a CKB key does not. */
export type SignedText = { publicKey: string; signature: string; message?: string }
/** One thing that happened to a badge, and its transaction. 'change' is also a recover. */
export type Happened = { action: 'issue' | 'mint' | 'give' | 'sell' | 'unlist' | 'buy' | 'swap' | 'change' | 'burn' | 'revoke' | 'export' | 'import'; hash: ccc.Hex }
export type Reader = { url: string; ok: boolean; why?: string }
export type RawState = { badge(id: ccc.HexLike, number: number): any; collection(id: ccc.HexLike): any; /** The time of the shard's last block, in seconds. */ time: number }
export type RawPlan = { acts: unknown[]; pay?: { lock: ccc.ScriptLike; amount: bigint }[]; /** True when an action looks at the clock: a text with a limit, a price that falls. */ timed?: boolean; files?: Uint8Array[]; out?: object }

/** A cell that holds a script. With `type`, the type script of that cell, it is looked up each time, so a script replaced
 *  in place is found where it is. Without it the out point is used as it is. */
export type CodeDep = ccc.CellDepLike & { type?: ccc.ScriptLike }

export declare class Sorus {
  constructor(options: { client: ccc.Client; shard: ccc.ScriptLike; deps: CodeDep[] })
  static testnet(client?: ccc.Client): Sorus
  readonly client: ccc.Client
  readonly shard: ccc.Hex
  readonly deps: CodeDep[]
  owner(owner: Owner): Promise<ccc.Hex>
  collections(organizer?: Owner): Promise<Collection[]>
  collection(id: ccc.HexLike): Promise<Collection | null>
  badge(id: ccc.HexLike, number: number): Promise<Badge | null>
  /** What somebody holds now. Anyone can give anyone a badge: show the collections you know, and the rest apart. */
  badgesOf(owner: Owner): Promise<Badge[]>
  badgesIn(id: ccc.HexLike): Promise<Badge[]>
  /** The picture of a badge, checked against its content. Null when it has none on chain. */
  picture(id: ccc.HexLike, number: number): Promise<{ type: Picture['type']; data: Uint8Array & { buffer: ArrayBuffer } } | null>
  /** What happened to a badge, oldest first. */
  history(id: ccc.HexLike, number: number): Promise<Happened[]>
  /** The root in the shard's live cell, read from the chain now. */
  root(): Promise<ccc.Hex>
  proof(id: ccc.HexLike, number: number): Promise<Proof>
  create(signer: ccc.Signer, options: { name: string; max: number; about?: Record<string, unknown>; /** Tells apart two collections of one organizer with the same name. */ salt?: string; issue?: To | To[] } & Partial<Rules>): Draft<Issued>
  issue(signer: ccc.Signer, id: ccc.HexLike, to: To | To[], options?: { content?: ccc.BytesLike; picture?: Picture; /** Leaves out who already has a badge of the collection when it is sent. With nobody left, an error of code 'exists'. */ once?: boolean }): Draft<Issued & { issued: { owner: ccc.Hex; number: number }[] }>
  give(signer: ccc.Signer, id: ccc.HexLike, number: number, to: Owner): Draft
  sell(signer: ccc.Signer, id: ccc.HexLike, number: number, options: { price: string | number; only?: Owner }): Draft
  unlist(signer: ccc.Signer, id: ccc.HexLike, number: number): Draft
  buy(signer: ccc.Signer, id: ccc.HexLike, number: number, options?: { most?: string | number; /** Who gets it, when it is not the signer. */ to?: Owner; locks?: ccc.ScriptLike[] }): Draft<{ price: string; cost: string }>
  burn(signer: ccc.Signer, id: ccc.HexLike, number: number): Draft
  /** Cancels badges of a `revocable` collection. Final. */
  revoke(signer: ccc.Signer, id: ccc.HexLike, numbers: number | number[]): Draft<Issued>
  /** Moves badges of a `recoverable` collection to another owner. */
  recover(signer: ccc.Signer, id: ccc.HexLike, numbers: number | number[], to: Owner): Draft<Issued>
  /** Gives badges of a `mutable` collection another content or picture, or each its own content. It ends their sale. */
  change(signer: ccc.Signer, id: ccc.HexLike, each: { number: number; content: ccc.BytesLike }[]): Draft<Issued>
  change(signer: ccc.Signer, id: ccc.HexLike, numbers: number | number[], to: { content?: ccc.BytesLike; picture?: Picture }): Draft<Issued>
  /** Names who else may issue (null: nobody), or gives the collection to the address `to`. An issuer named before stays, unless `issuer` says otherwise. */
  handOver(signer: ccc.Signer, id: ccc.HexLike, options: { to?: string | ccc.ScriptLike; issuer?: Owner | null }): Draft
  /** The text a passkey or a CKB key signs. `payTo` is the address a sale pays: a passkey has none of its own. */
  text(kind: 'give', id: ccc.HexLike, number: number, options: { to: Owner; seconds?: number }): Promise<TextRequest>
  text(kind: 'sell', id: ccc.HexLike, number: number, options: { price: string | number; payTo: string | ccc.ScriptLike; only?: Owner; seconds?: number }): Promise<TextRequest>
  text(kind: 'unlist' | 'burn', id: ccc.HexLike, number: number, options?: { seconds?: number }): Promise<TextRequest>
  /** The badge `number` for the one in `for`, of the same collection unless it says another. For swap(). */
  text(kind: 'swap', id: ccc.HexLike, number: number, options: { for: { collection?: ccc.HexLike; number: number }; seconds?: number }): Promise<TextRequest>
  /** Sends signed texts. Lists go in one transaction: up to 32, on different badges. */
  carry(signer: ccc.Signer, request: TextRequest | TextRequest[], signed: SignedText | SignedText[]): Draft
  /** Two people change badges, both or neither. One signed the text and the signer gives the badge it asks for; or both signed,
   *  each for the badge of the other, and the signer only pays the fee. */
  swap(signer: ccc.Signer, request: TextRequest | [TextRequest, TextRequest], signed: SignedText | [SignedText, SignedText]): Draft
  /** Any other action of SPEC.md, built with `raw`. */
  act(signer: ccc.Signer, make: (state: RawState, me: Uint8Array) => RawPlan | Promise<RawPlan>): Draft
  /** A new shard with the same scripts. About 172 CKB stay in its cell for ever. */
  createShard(signer: ccc.Signer): Promise<{ shard: { codeHash: ccc.Hex; hashType: string; args: ccc.Hex }; hash: ccc.Hex }>
}
/** The collection as one. `organizer` and `issuer` are null while its shards do not say the same. */
export type WideCollection = Omit<Collection, 'organizer' | 'movedTo'> & { organizer: ccc.Hex | null; movedTo: null; lanes: { max: number; issued: number }[] }
type SendOptions = Parameters<Draft['send']>[0]
/** One collection over several shards, for more people than one cell can serve. The calls are those of Sorus, and the
 *  numbers go round the shards. */
export declare class Lanes {
  /** The shards always in the same order. */
  constructor(options: { client: ccc.Client; shards: ccc.ScriptLike[]; deps: CodeDep[] })
  /** Finds the other shards of a collection from one of them. */
  static of(sorus: Sorus, id: ccc.HexLike): Promise<Lanes>
  readonly client: ccc.Client
  readonly deps: CodeDep[]
  readonly shards: ccc.Script[]
  /** The Sorus of each shard. */
  readonly lanes: Sorus[]
  /** Where a badge is: the shard, its number there, and the Sorus of that shard. */
  where(number: number): { lane: number; number: number; sorus: Sorus }
  /** The number in the collection of badge `n` of a lane, both as in proof(). */
  number(lane: number, n: number): number
  /** An error of code 'not-found' when the shards do not agree, as when it is not all made yet. */
  collection(id: ccc.HexLike): Promise<WideCollection | null>
  badge(id: ccc.HexLike, number: number): Promise<Badge | null>
  /** Only of collections made over these shards. */
  badgesOf(owner: Owner): Promise<Badge[]>
  badgesIn(id: ccc.HexLike): Promise<Badge[]>
  picture: Sorus['picture']
  history: Sorus['history']
  /** Checked with verify(proof, await lanes.root(proof.lane)). It says the badge's number in that lane. */
  proof(id: ccc.HexLike, number: number): Promise<Proof & { lane: number }>
  root(lane: number): Promise<ccc.Hex>
  /** One transaction for each shard, one after another. When it stops half way, the same call goes on from there. */
  create(signer: ccc.Signer, options: Omit<Parameters<Sorus['create']>[1], 'issue'>, send?: SendOptions): Promise<{ collection: ccc.Hex; hashes: ccc.Hex[] }>
  issue: Sorus['issue']
  give: Sorus['give']; sell: Sorus['sell']; unlist: Sorus['unlist']; buy: Sorus['buy']; burn: Sorus['burn']
  /** The numbers of one call are of one shard. */
  revoke: Sorus['revoke']; recover: Sorus['recover']; change: Sorus['change']
  /** One transaction for each shard, as create(). */
  handOver(signer: ccc.Signer, id: ccc.HexLike, options: Parameters<Sorus['handOver']>[2], send?: SendOptions): Promise<{ hashes: ccc.Hex[] }>
  /** The text says the number the badge has in its shard. */
  text: Sorus['text']
  carry: Sorus['carry']
  /** Two badges of one shard. */
  swap: Sorus['swap']
}
/** How one thing handed to a gatherer stands. JSON.stringify gives its state. */
export interface Ticket {
  readonly id: string
  readonly state: 'waiting' | 'sent' | 'done' | 'refused'
  /** Why it was refused, or was done already. */
  readonly why?: string
  /** Which badge an issue gave. It is final when the state is 'done'. */
  readonly number?: number
  readonly hash?: ccc.Hex
  /** Itself, when it is done or refused, or the gatherer stopped. */
  readonly finished: Promise<Ticket>
}
/** For a server: takes what many people signed, or who is to get a badge, and sends it in as few transactions as it can. */
export declare class Gatherer {
  constructor(sorus: Sorus | Lanes, signer: ccc.SignerCkbPrivateKey, options?: {
    /** The CKB set apart to pay from, for each shard. 200. */
    each?: string | number
    /** For how many seconds a finished ticket can still be asked for. 3600. */
    keep?: number
    /** 'sent', 'done', 'refused', 'resync' (somebody else used the shard), 'trouble'. */
    onEvent?: (kind: string, detail: any) => void
  })
  /** Sends one transaction, which sets the CKB apart, and starts. */
  start(): Promise<this>
  /** Sends nothing more, and what waited is not kept. */
  stop(): Promise<void>
  /** The signer is the organizer, or the issuer it named. With `once`, somebody who has a badge gets no other, and the ticket says its number. */
  issue(id: ccc.HexLike, to: Owner, options?: { content?: ccc.BytesLike; once?: boolean }): Promise<Ticket>
  issue(id: ccc.HexLike, to: Owner[], options?: { content?: ccc.BytesLike; once?: boolean }): Promise<Ticket[]>
  carry(request: TextRequest, signed: SignedText): Ticket
  carry(request: TextRequest[], signed: SignedText[]): Ticket[]
  swap(requests: [TextRequest, TextRequest], signed: [SignedText, SignedText]): Ticket
  ticket(id: string): Ticket | null
  report(): { waiting: number; sent: number; done: number; refused: number; lanes: { waiting: number; unconfirmed: number; heat?: number }[] }
}
/** The owner a passkey is, from its public key: 64 bytes, x then y. */
export declare function passkeyOwner(publicKey: ccc.BytesLike): ccc.Hex
/** The owner a plain CKB key is, from its compressed public key: 33 bytes. */
export declare function keyOwner(publicKey: ccc.BytesLike): ccc.Hex
/** The owner whose key signed `text`, a text of yours, or null. Put in it what it is for and a number used once. With a
 *  passkey, `host` is the domain of your page: what was signed on another page is then refused. */
export declare function whoSigned(text: string, signed: SignedText, options?: { host?: string }): ccc.Hex | null
/** What `proof` proves under `root`, or null, also when the proof is old. Never use `proof.root` for `root`. Read `root` from a node you trust, with sorus.root(). */
export declare function verify(proof: Proof, root: ccc.HexLike): Proven | null
/** The badges of an owner from readers nobody has to trust: each answer is checked against the root `live()` reads: () => sorus.root(). */
export declare function ask(urls: string[], owner: ccc.Hex, live: () => Promise<ccc.Hex>): Promise<{ root: ccc.Hex; badges: Badge[]; collections: Collection[]; readers: Reader[] }>
/** Every value, text and action of SPEC.md, for act(). */
export declare const raw: any
