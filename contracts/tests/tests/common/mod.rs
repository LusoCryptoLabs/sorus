//! A world with one shard, its tree and a few people, and builders for every action, written
//! from SPEC.md. Each builder returns the honest bytes and the changes it makes; a test
//! breaks one thing and names the code it expects.
#![allow(dead_code)]
use blake2b_ref::{Blake2b, Blake2bBuilder};
use ckb_testtool::builtin::ALWAYS_SUCCESS;
use ckb_testtool::ckb_crypto::secp::Privkey;
use ckb_testtool::ckb_hash::blake2b_256;
use ckb_testtool::ckb_types::core::{HeaderBuilder, ScriptHashType, TransactionBuilder};
use ckb_testtool::ckb_types::{bytes::Bytes, packed::*, prelude::*, H256 as CkbH256};
use ckb_testtool::context::Context;
use p256::ecdsa::{signature::hazmat::PrehashSigner, Signature as P256Sig, SigningKey as P256Key};
use sparse_merkle_tree::{default_store::DefaultStore, traits::Hasher, SparseMerkleTree, H256};

pub type W32 = [u8; 32];
pub const CKB: u64 = 100_000_000;
pub const CAP: u64 = 300 * CKB;
pub const ZERO: W32 = [0; 32];
pub const BURNED: W32 = [0xff; 32];
pub const LIMIT: u128 = 1 << 96;
const REL: &str = "target/riscv64imac-unknown-none-elf/release";

pub struct Hh(Blake2b);
impl Default for Hh {
    fn default() -> Self {
        Hh(Blake2bBuilder::new(32).personal(b"ckb-default-hash").build())
    }
}
impl Hasher for Hh {
    fn write_h256(&mut self, h: &H256) {
        self.0.update(h.as_slice());
    }
    fn write_byte(&mut self, b: u8) {
        self.0.update(&[b]);
    }
    fn finish(self) -> H256 {
        let mut o = [0u8; 32];
        self.0.finalize(&mut o);
        o.into()
    }
}
pub type Smt = SparseMerkleTree<Hh, H256, DefaultStore<H256>>;

pub fn h(parts: &[&[u8]]) -> W32 {
    blake2b_256(parts.concat())
}
pub fn event_key(id: &W32) -> W32 {
    h(&[&[1], id])
}
pub fn badge_key(id: &W32, n: u32) -> W32 {
    h(&[&[2], id, &n.to_le_bytes()])
}

#[derive(Clone, Debug)]
pub struct T {
    pub flags: u8,
    pub royalty: u16,
    pub price: u128,
    pub currency: W32,
    pub dna: W32,
}
pub const CLOSED: T = T { flags: 0, royalty: 0, price: 0, currency: ZERO, dna: ZERO };
pub const REVOKED: W32 = [0xfe; 32];
pub const BOUND: T = T { flags: 2, ..CLOSED };
pub const REVOCABLE: T = T { flags: 4, ..CLOSED };
pub const RECOVERABLE: T = T { flags: 8, ..CLOSED };
pub const MUTABLE: T = T { flags: 16, ..CLOSED };
impl T {
    pub fn bytes(&self) -> Vec<u8> {
        [&[self.flags][..], &self.royalty.to_le_bytes(), &self.price.to_le_bytes(), &self.currency, &self.dna].concat()
    }
}
#[derive(Clone, Debug)]
pub struct Ev {
    pub id: W32,
    pub org: W32,
    pub issuer: W32,
    pub from: W32,
    pub max: u32,
    pub issued: u32,
    pub meta: W32,
    pub t: T,
    pub gone: W32,
}
impl Ev {
    pub fn fields(&self) -> Vec<u8> {
        [&self.org[..], &self.issuer, &self.from, &self.max.to_le_bytes(), &self.issued.to_le_bytes(), &self.meta, &self.t.bytes()].concat()
    }
    pub fn value(&self) -> W32 {
        h(&[&self.fields()])
    }
    pub fn exported(&self, dest: &W32) -> W32 {
        h(&[b"X", dest, &self.fields()])
    }
    pub fn with(&self, issued: u32) -> Ev {
        Ev { issued, ..self.clone() }
    }
    /// The "event read" of an action, and the entry's value: exported when `gone` is not zero.
    pub fn read(&self) -> Vec<u8> {
        [&self.fields()[..], &self.gone].concat()
    }
    pub fn entry(&self) -> W32 {
        if self.gone == ZERO { self.value() } else { self.exported(&self.gone) }
    }
    pub fn key(&self) -> W32 {
        event_key(&self.id)
    }
}
#[derive(Clone, Debug)]
pub struct B {
    pub id: W32,
    pub n: u32,
    pub content: W32,
    pub seq: u32,
    pub owner: W32,
    pub flags: u8,
    pub royalty: u16,
    /// Zero, or the hash of the sale it is listed for.
    pub listing: W32,
}
impl B {
    pub fn rules(&self) -> [u8; 3] {
        let r = self.royalty.to_le_bytes();
        [self.flags, r[0], r[1]]
    }
    pub fn head(&self) -> Vec<u8> {
        [&self.id[..], &self.n.to_le_bytes(), &self.content, &self.seq.to_le_bytes(), &self.rules()].concat()
    }
    pub fn value(&self) -> W32 {
        h(&[&self.owner, &self.content, &self.seq.to_le_bytes(), &self.rules(), &self.listing])
    }
    pub fn exported(&self, dest: &W32) -> W32 {
        h(&[b"x", dest, &self.owner, &self.content, &self.rules()])
    }
    /// The next `seq` under `owner`, not for sale.
    pub fn to(&self, owner: W32) -> B {
        B { owner, seq: self.seq.wrapping_add(1), listing: ZERO, ..self.clone() }
    }
    /// The same badge listed for `s`, as `list` leaves it but for the `seq`.
    pub fn at(&self, s: &Sale) -> B {
        B { listing: s.hash(), ..self.clone() }
    }
    pub fn key(&self) -> W32 {
        badge_key(&self.id, self.n)
    }
}
#[derive(Clone, Debug)]
pub struct Sale {
    pub pay_to: W32,
    pub only: W32,
    pub currency: W32,
    pub start: u128,
    pub end: u128,
    pub t0: u64,
    pub t1: u64,
}
impl Sale {
    pub fn fixed(pay_to: W32, price: u128) -> Sale {
        Sale { pay_to, only: ZERO, currency: ZERO, start: price, end: price, t0: 0, t1: 0 }
    }
    pub fn bytes(&self) -> Vec<u8> {
        [&self.pay_to[..], &self.only, &self.currency, &self.start.to_le_bytes(), &self.end.to_le_bytes(), &self.t0.to_le_bytes(), &self.t1.to_le_bytes()].concat()
    }
    pub fn hash(&self) -> W32 {
        h(&[&self.bytes()])
    }
}

// ---- owners that are keys ----
pub enum Who<'a> {
    Actor,
    Key(&'a Privkey, u64),
    Pass(&'a P256Key, u64),
}
pub fn key(n: u8) -> Privkey {
    Privkey::from_slice(&[n; 32])
}
pub fn pkey(n: u8) -> P256Key {
    P256Key::from_slice(&[n; 32]).unwrap()
}
pub fn pkh(k: &Privkey) -> Vec<u8> {
    h(&[&k.pubkey().unwrap().serialize()])[..20].to_vec()
}
pub fn ppub(k: &P256Key) -> Vec<u8> {
    k.verifying_key().to_encoded_point(false).as_bytes()[1..].to_vec()
}
pub fn key_owner(k: &Privkey) -> W32 {
    h(&[b"k", &[0], &pkh(k)])
}
pub fn pass_owner(k: &P256Key) -> W32 {
    h(&[b"k", &[1], &h(&[&ppub(k)])[..20]])
}
fn sha(parts: &[&[u8]]) -> W32 {
    use sha2::{Digest, Sha256};
    Sha256::digest(parts.concat()).into()
}
pub fn b64url(b: &[u8]) -> String {
    const A: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
    let mut out = String::new();
    for c in b.chunks(3) {
        let n = (c[0] as u32) << 16 | (*c.get(1).unwrap_or(&0) as u32) << 8 | *c.get(2).unwrap_or(&0) as u32;
        for k in 0..=c.len() {
            out.push(A[(n >> (18 - 6 * k) & 63) as usize] as char);
        }
    }
    out
}
pub fn hx(b: &W32) -> String {
    let f = |x: &[u8]| x.iter().map(|v| format!("{v:02x}")).collect::<String>();
    format!("{} {}", f(&b[..16]), f(&b[16..]))
}
/// The text of section 7, written from the specification.
pub fn text(action: &str, b: &B, lines: &[(&str, String)], until: u64, shard: &W32) -> String {
    let mut t = format!("CKB badge shard\naction: {action}\nnumber: {}\nseq: {}", b.n, b.seq);
    for (k, v) in lines {
        t += &format!("\n{k}: {v}");
    }
    let until = if until == 0 { "no limit".into() } else { until.to_string() };
    t + &format!("\nsend before: {until}\nevent: {}\nshard: {}", hx(&b.id), hx(shard))
}
/// The auth field of a passkey with this authenticator data and client data, signed for real.
pub fn pass_auth(k: &P256Key, until: u64, ad: &[u8], cd: &[u8]) -> Vec<u8> {
    let sig: P256Sig = k.sign_prehash(&sha(&[ad, &sha(&[cd])])).unwrap();
    let p = ppub(k);
    [&[1u8][..], &until.to_le_bytes(), &h(&[&p])[..20], &(ad.len() as u16).to_le_bytes(), ad, &(cd.len() as u16).to_le_bytes(), cd, &p, &sig.to_bytes()].concat()
}
pub fn auth(who: &Who, text: impl Fn(u64) -> String) -> Vec<u8> {
    match who {
        Who::Actor => vec![0xff],
        Who::Key(k, until) => {
            let d = h(&[b"Nervos Message:", text(*until).as_bytes()]);
            [&[0u8][..], &until.to_le_bytes(), &pkh(k), &k.sign_recoverable(&CkbH256::from(d)).unwrap().serialize()].concat()
        }
        Who::Pass(k, until) => {
            let ad = [&[0x11u8; 32][..], &[5], &7u32.to_be_bytes()].concat();
            let cd = format!("{{\"type\":\"webauthn.get\",\"challenge\":\"{}\",\"origin\":\"https://testnet.joyid.dev\",\"crossOrigin\":false}}", b64url(text(*until).as_bytes())).into_bytes();
            pass_auth(k, *until, &ad, &cd)
        }
    }
}

// ---- actions ----
#[derive(Clone, Debug)]
pub struct A {
    pub f: Vec<u8>,
    pub ch: Vec<(W32, W32)>,
}
pub struct W {
    pub ctx: Context,
    pub code: OutPoint,
    pub deps: Vec<OutPoint>,
    pub any: OutPoint,
    pub ty: Script,
    pub lock: Script,
    pub smt: Smt,
    pub org: Script,
    pub ana: Script,
    pub joao: Script,
    pub maria: Script,
    /// The hashes that prove a committed content, for `import_badge`.
    pub path: Option<Vec<W32>>,
}
pub fn hash(s: &Script) -> W32 {
    s.calc_script_hash().as_slice().try_into().unwrap()
}
#[derive(Clone)]
pub struct Opt {
    pub outs: Vec<(CellOutput, Bytes)>,
    /// Times (seconds) of the header deps, in order.
    pub headers: Vec<u64>,
    /// Time of the block that committed the shard input; its header is a dep after `headers`.
    pub born: Option<u64>,
    /// Cell deps put first, so an action can name them by index.
    pub first_deps: Vec<OutPoint>,
    pub heat: u8,
    pub since: u64,
    pub payload: Option<Vec<u8>>,
    pub data: Option<Vec<u8>>,
    pub cap: Option<u64>,
    pub second_actor: bool,
    pub no_actor: bool,
    pub drop_output: bool,
    pub out_lock: Option<Script>,
    /// The capacity and the lock of the shard input.
    pub in_cap: Option<u64>,
    pub in_lock: Option<Script>,
    /// Bytes in the ignored fields of the witness.
    pub junk: usize,
    pub no_auth: bool,
    /// The shard is the last input and the last output.
    pub last: bool,
    /// The actor's cells have a type and data.
    pub typed: bool,
    /// New shards beside, with these roots.
    pub news: Vec<W32>,
}
impl Default for Opt {
    fn default() -> Self {
        Opt { outs: vec![], headers: vec![], born: None, first_deps: vec![], heat: 0, since: 0, payload: None, data: None, cap: None, second_actor: false, no_actor: false, drop_output: false, out_lock: None, in_cap: None, junk: 0, no_auth: false, last: false, typed: false, news: vec![], in_lock: None }
    }
}
pub fn outs(o: Vec<(CellOutput, Bytes)>) -> Opt {
    Opt { outs: o, ..Default::default() }
}
pub fn plain(cap: u64, lock: &Script) -> (CellOutput, Bytes) {
    (CellOutput::new_builder().capacity(cap.pack()).lock(lock.clone()).build(), Bytes::new())
}

fn ht() -> ScriptHashType {
    if std::env::var("SHARD_UPGRADABLE").is_ok() { ScriptHashType::Type } else { ScriptHashType::Data2 }
}
/// SHARD_TYPE and SHARD_GUARD name the binaries, or are "none" for a stand-in that accepts
/// everything, so that each script can be judged alone.
fn bin(var: &str, default: &str) -> Bytes {
    match std::env::var(var).as_deref() {
        Ok("none") => ALWAYS_SUCCESS.clone(),
        Ok(p) => std::fs::read(p).unwrap_or_else(|_| panic!("missing {p}")).into(),
        Err(_) => std::fs::read(default).unwrap_or_else(|_| panic!("build first: {default}")).into(),
    }
}
pub fn alone(var: &str) -> bool {
    std::env::var(if var == "guard" { "SHARD_TYPE" } else { "SHARD_GUARD" }).as_deref() == Ok("none")
}

impl W {
    pub fn new() -> W {
        let mut ctx = Context::default();
        let code = ctx.deploy_cell(bin("SHARD_TYPE", &format!("../type/{REL}/badge-shard")));
        let guard = ctx.deploy_cell(bin("SHARD_GUARD", &format!("../guard/{REL}/badge-guard")));
        let any = ctx.deploy_cell(ALWAYS_SUCCESS.clone());
        let d = "deps/";
        let deps = vec![ctx.deploy_cell(std::fs::read(format!("{d}ckb-auth.bin")).unwrap().into()), ctx.deploy_cell(std::fs::read(format!("{d}auth_libecc.bin")).unwrap().into())];
        let lock = ctx.build_script_with_hash_type(&guard, ht(), Bytes::new()).unwrap();
        let ty = Self::shard_type(&mut ctx, &code, &lock, 0x51);
        let p = |ctx: &mut Context, t: u8| ctx.build_script(&any, Bytes::from(vec![t])).unwrap();
        let (org, ana, joao, maria) = (p(&mut ctx, 1), p(&mut ctx, 2), p(&mut ctx, 3), p(&mut ctx, 4));
        W { ctx, code, deps, any, ty, lock, smt: Smt::default(), org, ana, joao, maria, path: None }
    }
    fn shard_type(ctx: &mut Context, code: &OutPoint, lock: &Script, id: u8) -> Script {
        let args = [&[id; 32][..], lock.code_hash().as_slice()].concat();
        ctx.build_script_with_hash_type(code, ht(), Bytes::from(args)).unwrap()
    }
    pub fn me(&self) -> W32 {
        hash(&self.ty)
    }
    pub fn set(&mut self, k: W32, v: W32) {
        self.smt.update(k.into(), v.into()).unwrap();
    }
    pub fn root(&self) -> W32 {
        self.smt.root().as_slice().try_into().unwrap()
    }
    pub fn get(&self, k: &W32) -> W32 {
        self.smt.get(&(*k).into()).unwrap().as_slice().try_into().unwrap()
    }
    /// A token: any script stands in for it here, since the shard only compares its hash.
    pub fn token(&mut self, t: u8) -> Script {
        let any = self.any.clone();
        self.ctx.build_script(&any, Bytes::from(vec![0x70, t])).unwrap()
    }
    pub fn event(&mut self, t: T, max: u32) -> Ev {
        let org = hash(&self.org);
        let e = Ev { id: h(&[b"e", &org, &[7; 32]]), org, issuer: ZERO, from: ZERO, max, issued: 0, meta: h(&[b"{}"]), t, gone: ZERO };
        self.set(e.key(), e.value());
        e
    }
    /// Puts a badge of `e` in the tree, as if issued.
    pub fn give(&mut self, e: &mut Ev, owner: W32) -> B {
        e.issued += 1;
        self.set(e.key(), e.value());
        let b = B { id: e.id, n: e.issued, content: [e.issued as u8; 32], seq: 0, owner, flags: e.t.flags & 30, royalty: e.t.royalty, listing: ZERO };
        self.set(b.key(), b.value());
        b
    }
    /// Puts the badge in the tree listed for `s`, and returns it so.
    pub fn listed(&mut self, b: &B, s: &Sale) -> B {
        let b = b.at(s);
        self.set(b.key(), b.value());
        b
    }

    pub fn create(&self, actor: &Script, salt: u8, t: &T, max: u32, data: &[u8]) -> (A, Ev) {
        self.create2(actor, ZERO, salt, t, max, data)
    }
    pub fn create2(&self, actor: &Script, issuer: W32, salt: u8, t: &T, max: u32, data: &[u8]) -> (A, Ev) {
        let org = hash(actor);
        let e = Ev { id: h(&[b"e", &org, &[salt; 32]]), org, issuer, from: ZERO, max, issued: 0, meta: h(&[data]), t: t.clone(), gone: ZERO };
        let f = [&[1u8][..], &[salt; 32], &issuer, &max.to_le_bytes(), &t.bytes(), &(data.len() as u32).to_le_bytes(), data].concat();
        (A { f, ch: vec![(e.key(), e.value())] }, e)
    }
    pub fn issue(&self, e: &Ev, to: &[W32]) -> A {
        let mut f = [&[2u8][..], &e.id, &e.fields(), &(to.len() as u16).to_le_bytes()].concat();
        let mut ch = vec![(e.key(), e.with(e.issued + to.len() as u32).value())];
        for (k, o) in to.iter().enumerate() {
            let n = e.issued + 1 + k as u32;
            f.extend([&o[..], &[n as u8; 32], &[0]].concat());
            let b = B { id: e.id, n, content: [n as u8; 32], seq: 0, owner: *o, flags: e.t.flags & 30, royalty: e.t.royalty, listing: ZERO };
            ch.push((b.key(), b.value()));
        }
        A { f, ch }
    }
    pub fn transfer(&self, b: &B, to: W32, who: &Who) -> A {
        let me = self.me();
        let a = auth(who, |u| text("transfer", b, &[("to", hx(&to))], u, &me));
        A { f: [&[3u8][..], &b.head(), &b.listing, &to, &a].concat(), ch: vec![(b.key(), b.to(to).value())] }
    }
    pub fn list(&self, b: &B, s: &Sale, who: &Who) -> A {
        let me = self.me();
        let mut l = vec![("price", s.start.to_string())];
        if s.end < s.start {
            l.extend([("falls to", s.end.to_string()), ("from time", s.t0.to_string()), ("to time", s.t1.to_string())]);
        }
        l.push(("currency", if s.currency == ZERO { "shannon (100000000 is 1 CKB)".into() } else { hx(&s.currency) }));
        l.push(("pay to", hx(&s.pay_to)));
        if s.only != ZERO {
            l.push(("only to", hx(&s.only)));
        }
        if b.royalty != 0 {
            l.push(("royalty", format!("{} of 10000", b.royalty)));
        }
        let a = auth(who, |u| text("list", b, &l, u, &me));
        A { f: [&[4u8][..], &b.head(), &b.listing, &s.bytes(), &a].concat(), ch: vec![(b.key(), b.to(b.owner).at(s).value())] }
    }
    pub fn unlist(&self, b: &B, who: &Who) -> A {
        let me = self.me();
        let a = auth(who, |u| text("unlist", b, &[], u, &me));
        A { f: [&[5u8][..], &b.head(), &b.listing, &a].concat(), ch: vec![(b.key(), b.to(b.owner).value())] }
    }
    /// `e` is given when the badge pays a royalty: the event entry is read.
    pub fn fill(&self, b: &B, s: &Sale, buyer: &Script, header: u32, pay: u32, e: Option<(&Ev, u32)>) -> A {
        self.fill_to(b, s, hash(buyer), header, pay, e)
    }
    pub fn fill_to(&self, b: &B, s: &Sale, to: W32, header: u32, pay: u32, e: Option<(&Ev, u32)>) -> A {
        let mut f = [&[6u8][..], &b.head(), &b.owner, &s.bytes(), &to, &header.to_le_bytes(), &pay.to_le_bytes()].concat();
        let mut ch = vec![(b.key(), b.to(to).value())];
        if let Some((e, i)) = e {
            f.extend([&e.read()[..], &i.to_le_bytes()].concat());
            ch.push((e.key(), e.entry()));
        }
        A { f, ch }
    }
    pub fn burn(&self, b: &B, who: &Who) -> A {
        let me = self.me();
        let a = auth(who, |u| text("burn", b, &[], u, &me));
        A { f: [&[7u8][..], &b.head(), &b.listing, &a].concat(), ch: vec![(b.key(), BURNED)] }
    }
    pub fn mint(&self, e: &Ev, to: &Script, pay: u32) -> A {
        self.mint_to(e, hash(to), pay)
    }
    pub fn mint_to(&self, e: &Ev, to: W32, pay: u32) -> A {
        let n = e.issued + 1;
        let b = B { id: e.id, n, content: ZERO, seq: 0, owner: to, flags: e.t.flags & 30, royalty: e.t.royalty, listing: ZERO };
        A { f: [&[8u8][..], &e.id, &e.fields(), &to, &ZERO, &[0], &pay.to_le_bytes()].concat(), ch: vec![(e.key(), e.with(n).value()), (b.key(), b.value())] }
    }
    pub fn swap(&self, a: &B, b: &B, wa: &Who, wb: &Who) -> A {
        let me = self.me();
        let l = |x: &B| [("for number", x.n.to_string()), ("for seq", x.seq.to_string()), ("for event", hx(&x.id))];
        let aa = auth(wa, |u| text("swap", a, &l(b), u, &me));
        let ab = auth(wb, |u| text("swap", b, &l(a), u, &me));
        A {
            f: [&[9u8][..], &a.head(), &a.listing, &b.head(), &b.listing, &aa, &ab].concat(),
            ch: vec![(a.key(), a.to(b.owner).value()), (b.key(), b.to(a.owner).value())],
        }
    }
    pub fn export(&self, b: &B, dest: W32, who: &Who) -> A {
        let me = self.me();
        let a = auth(who, |u| text("export", b, &[("to", hx(&dest))], u, &me));
        A { f: [&[10u8][..], &b.head(), &b.listing, &dest, &a].concat(), ch: vec![(b.key(), b.exported(&dest))] }
    }
    pub fn export_event(&self, e: &Ev, dest: W32) -> A {
        A { f: [&[11u8][..], &e.id, &e.fields(), &dest].concat(), ch: vec![(e.key(), e.exported(&dest))] }
    }
    pub fn import_event(&self, old: &Ev, src: &Source2, dep: u32) -> (A, Ev) {
        let e = Ev { id: h(&[b"i", &src.ty, &old.id]), from: src.ty, ..old.clone() };
        let p = src.proof(old.key());
        (A { f: [&[12u8][..], &old.id, &src.ty, &dep.to_le_bytes(), &old.fields(), &(p.len() as u32).to_le_bytes(), &p].concat(), ch: vec![(e.key(), e.value())] }, e)
    }
    pub fn import_badge(&self, e: &Ev, old: &B, src: &Source2, dep: u32) -> (A, B) {
        let b = B { id: e.id, seq: 0, listing: ZERO, ..old.clone() };
        let p = src.proof(old.key());
        let path = self.path.clone().unwrap_or_default();
        let f = [&[13u8][..], &old.id, &e.read(), &old.n.to_le_bytes(), &old.owner, &old.content, &[path.len() as u8], &path.concat(), &dep.to_le_bytes(), &(p.len() as u32).to_le_bytes(), &p].concat();
        (A { f, ch: vec![(e.key(), e.entry()), (b.key(), b.value())] }, b)
    }

    pub fn hand_over(&self, e: &Ev, org: W32, issuer: W32, index: u32) -> (A, Ev) {
        let n = Ev { org, issuer, ..e.clone() };
        (A { f: [&[14u8][..], &e.id, &e.read(), &org, &issuer, &index.to_le_bytes()].concat(), ch: vec![(e.key(), n.entry())] }, n)
    }
    pub fn revoke(&self, b: &B, e: &Ev) -> A {
        let f = [&[15u8][..], &b.head(), &b.owner, &b.listing, &e.read()].concat();
        A { f, ch: vec![(b.key(), REVOKED), (e.key(), e.entry())] }
    }
    pub fn amend(&self, b: &B, to: W32, content: W32, e: &Ev) -> (A, B) {
        let n = B { content, ..b.to(to) };
        let f = [&[16u8][..], &b.head(), &b.owner, &b.listing, &to, &content, &e.read()].concat();
        (A { f, ch: vec![(b.key(), n.value()), (e.key(), e.entry())] }, n)
    }

    /// One transaction with these actions. On success the tree moves on.
    pub fn run(&mut self, actor: &Script, acts: &[A], o: Opt) -> Result<u64, String> {
        let mut after = Smt::default();
        std::mem::swap(&mut after, &mut self.smt);
        let old_root: W32 = after.root().as_slice().try_into().unwrap();
        let mut keys: Vec<H256> = acts.iter().flat_map(|a| a.ch.iter().map(|c| c.0.into())).collect();
        keys.sort();
        keys.dedup();
        let proof = after.merkle_proof(keys.clone()).unwrap().compile(keys.clone()).unwrap().0;
        let undo: Vec<(H256, H256)> = keys.iter().map(|k| (*k, after.get(k).unwrap())).collect();
        for a in acts {
            for (k, v) in &a.ch {
                after.update((*k).into(), (*v).into()).unwrap();
            }
        }
        let new_root: W32 = after.root().as_slice().try_into().unwrap();
        let honest = [&(acts.len() as u16).to_le_bytes()[..], &acts.iter().flat_map(|a| a.f.clone()).collect::<Vec<u8>>(), &proof].concat();
        let r = self.send(actor, old_root, new_root, o.payload.clone().unwrap_or(honest), &o);
        if r.is_err() {
            for (k, v) in undo {
                after.update(k, v).unwrap();
            }
        }
        self.smt = after;
        r
    }
    pub fn send(&mut self, actor: &Script, old_root: W32, new_root: W32, payload: Vec<u8>, o: &Opt) -> Result<u64, String> {
        let state = |r: &W32, heat: u8| [&[3u8][..], r, &[heat]].concat();
        let rested = if o.since >> 56 == 0x80 { (o.since & 0x00ff_ffff_ffff_ffff).min(255) as u32 } else { 0 };
        let heat = ((o.heat as u32).saturating_sub(2 * rested) + 1).min(255) as u8;
        let toll = if heat > 16 { 100_000u64 << (heat - 16).min(40) } else { 0 };
        let cell = |cap: u64, lock: Script| CellOutput::new_builder().capacity(cap.pack()).lock(lock).type_(Some(self.ty.clone()).pack()).build();
        let cap_in = o.in_cap.unwrap_or(CAP);
        let shard = self.ctx.create_cell(cell(cap_in, o.in_lock.clone().unwrap_or(self.lock.clone())), state(&old_root, o.heat).into());
        let shard_in = CellInput::new_builder().previous_output(shard.clone()).since(o.since.pack()).build();
        let mut tx = TransactionBuilder::default();
        if !o.last { tx = tx.input(shard_in.clone()); }
        let tok = { let any = self.any.clone(); self.ctx.build_script(&any, Bytes::from(vec![0x70u8, 0x55])).unwrap() };
        let mut pay_in = |ctx: &mut Context, lock: &Script| {
            let c = if o.typed { ctx.create_cell(CellOutput::new_builder().capacity((100_000_000 * CKB).pack()).lock(lock.clone()).type_(Some(tok.clone()).pack()).build(), Bytes::from(vec![1u8; 300])) } else { ctx.create_cell(plain(100_000_000 * CKB, lock).0, Bytes::new()) };
            CellInput::new_builder().previous_output(c).build()
        };
        if !o.no_actor {
            tx = tx.input(pay_in(&mut self.ctx, actor));
        }
        if o.second_actor {
            let l = self.maria.clone();
            tx = tx.input(pay_in(&mut self.ctx, &l));
        }
        if o.last { tx = tx.input(shard_in.clone()); }
        if !o.drop_output && !o.last {
            tx = tx.output(cell(o.cap.unwrap_or(cap_in.wrapping_add(toll)), o.out_lock.clone().unwrap_or(self.lock.clone()))).output_data(Bytes::from(o.data.clone().unwrap_or(state(&new_root, heat))).pack());
        }
        for (c, d) in &o.outs {
            tx = tx.output(c.clone()).output_data(d.pack());
        }
        for root in &o.news {
            let raw = tx.clone().build();
            let i = raw.outputs().len() as u64;
            let first = raw.inputs().get(0).unwrap();
            let id = h(&[first.as_slice(), &i.to_le_bytes()]);
            let args = [&id[..], self.lock.code_hash().as_slice()].concat();
            let code = self.code.clone();
            let ty = self.ctx.build_script_with_hash_type(&code, ht(), Bytes::from(args)).unwrap();
            let c = CellOutput::new_builder().capacity(CAP.pack()).lock(self.lock.clone()).type_(Some(ty).pack()).build();
            tx = tx.output(c).output_data(Bytes::from([&[3u8][..], root, &[0]].concat()).pack());
        }
        if o.last {
            let c = CellOutput::new_builder().capacity(o.cap.unwrap_or(cap_in.wrapping_add(toll)).pack()).lock(self.lock.clone()).type_(Some(self.ty.clone()).pack()).build();
            tx = tx.output(c).output_data(Bytes::from([&[3u8][..], &new_root, &[heat]].concat()).pack());
        }
        // every cell was committed in some block; only `born` puts that block among the header deps
        let first = HeaderBuilder::default().timestamp(1000u64.pack()).number(1u64.pack()).build();
        self.ctx.insert_header(first.clone());
        self.ctx.link_cell_with_block(shard.clone(), first.hash(), 0);
        for (i, t) in o.headers.iter().chain(o.born.iter()).enumerate() {
            let hd = HeaderBuilder::default().timestamp((t * 1000 + 999).pack()).number((1000 + i as u64).pack()).build();
            self.ctx.insert_header(hd.clone());
            tx = tx.header_dep(hd.hash());
            if i == o.headers.len() {
                self.ctx.link_cell_with_block(shard.clone(), hd.hash(), 0);
            }
        }
        let auths = if o.no_auth { vec![] } else { self.deps.clone() };
        for d in o.first_deps.iter().chain(auths.iter()) {
            tx = tx.cell_dep(CellDep::new_builder().out_point(d.clone()).build());
        }
        let mut wa = WitnessArgs::new_builder().output_type(Some(Bytes::from(payload)).pack());
        if o.junk > 0 { wa = wa.lock(Some(Bytes::from(vec![7u8; o.junk / 2])).pack()).input_type(Some(Bytes::from(vec![7u8; o.junk - o.junk / 2])).pack()); }
        let wa = wa.build();
        if o.last { tx = tx.witness(Bytes::new().pack()); }
        let tx = self.ctx.complete_tx(tx.witness(RAW.with(|r| r.borrow().clone()).map(Bytes::from).unwrap_or(wa.as_bytes()).pack()).build());
        LAST.with(|l| *l.borrow_mut() = (tx.hash().as_slice().to_vec(), tx.data().as_slice().len()));
        self.ctx.verify_tx(&tx, 3_500_000_000).map_err(|e| format!("{e}"))
    }
}

/// Another shard, seen as a cell dep.
pub struct Source2 {
    pub smt: Smt,
    pub ty: W32,
    pub script: Script,
}
impl Source2 {
    pub fn new(w: &mut W, id: u8) -> Source2 {
        let (code, lock) = (w.code.clone(), w.lock.clone());
        let script = W::shard_type(&mut w.ctx, &code, &lock, id);
        Source2 { smt: Smt::default(), ty: hash(&script), script }
    }
    pub fn set(&mut self, k: W32, v: W32) {
        self.smt.update(k.into(), v.into()).unwrap();
    }
    pub fn proof(&self, k: W32) -> Vec<u8> {
        self.smt.merkle_proof(vec![k.into()]).unwrap().compile(vec![k.into()]).unwrap().0
    }
    pub fn cell(&self, w: &mut W, data: Option<Vec<u8>>) -> OutPoint {
        let d = data.unwrap_or([&[3u8][..], self.smt.root().as_slice(), &[3]].concat());
        let c = CellOutput::new_builder().capacity(CAP.pack()).lock(w.lock.clone()).type_(Some(self.script.clone()).pack()).build();
        w.ctx.create_cell(c, d.into())
    }
}

#[track_caller]
pub fn refused(r: Result<u64, String>, code: i8) {
    let e = r.expect_err("should be refused");
    assert!(e.contains(&format!("error code {code} ")), "expected code {code}, got: {e}");
}
/// For the two faults where the guard's code differs from the type's.
#[track_caller]
pub fn refused2(r: Result<u64, String>, ty: i8, guard: i8) {
    refused(r, if alone("type") { ty } else { guard })
}

/// Every op of a proof with its offset: (offset, op, length of its operand).
pub fn ops(p: &[u8]) -> Vec<(usize, u8, usize)> {
    let mut v = vec![];
    let mut i = 0;
    while i < p.len() {
        let n = match p[i] { 0x4c | 0x48 => 0, 0x50 => 32, 0x51 => 65, 0x4f => 1, _ => panic!("op {}", p[i]) };
        v.push((i, p[i], n));
        i += 1 + n;
    }
    v
}


pub fn proof_of(t: &Smt, keys: &[W32]) -> Vec<u8> {
    let mut k: Vec<H256> = keys.iter().map(|k| (*k).into()).collect();
    k.sort();
    k.dedup();
    t.merkle_proof(k.clone()).unwrap().compile(k).unwrap().0
}
pub fn root_from(p: &[u8], leaves: &[(W32, W32)]) -> W32 {
    let l = leaves.iter().map(|(k, v)| ((*k).into(), (*v).into())).collect();
    sparse_merkle_tree::CompiledMerkleProof(p.to_vec()).compute_root::<Hh>(l).unwrap().as_slice().try_into().unwrap()
}

/// The hash and the size of the last transaction, and a witness to use in place of the honest one.
thread_local! { pub static LAST: std::cell::RefCell<(Vec<u8>, usize)> = std::cell::RefCell::new((vec![], 0)); }
thread_local! { pub static RAW: std::cell::RefCell<Option<Vec<u8>>> = std::cell::RefCell::new(None); }
