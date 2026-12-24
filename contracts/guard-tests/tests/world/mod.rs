//! One shard cell, its tree, a few people, and a builder for the bytes of every action.
#![allow(dead_code)]
use blake2b_ref::{Blake2b, Blake2bBuilder};
use ckb_testtool::builtin::ALWAYS_SUCCESS;
use ckb_testtool::ckb_crypto::secp::Privkey;
use ckb_testtool::ckb_hash::blake2b_256;
pub use ckb_testtool::ckb_types::{bytes::Bytes, core::ScriptHashType, packed::*, prelude::*};
use ckb_testtool::ckb_types::{core::HeaderBuilder, core::TransactionBuilder, H256 as Hash};
use ckb_testtool::context::Context;
use p256::ecdsa::{signature::hazmat::PrehashSigner, Signature, SigningKey};
use sha2::{Digest, Sha256};
use sparse_merkle_tree::{default_store::DefaultStore, traits::Hasher, SparseMerkleTree, H256};

pub type W32 = [u8; 32];
pub const ZERO: W32 = [0; 32];
pub const CKB: u64 = 100_000_000;
pub const CAP: u64 = 300 * CKB;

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
pub type Tree = SparseMerkleTree<Hh, H256, DefaultStore<H256>>;
pub fn w32(h: &H256) -> W32 {
    h.as_slice().try_into().unwrap()
}
pub fn h(parts: &[&[u8]]) -> W32 {
    blake2b_256(parts.concat())
}
pub fn hash(s: &Script) -> W32 {
    s.calc_script_hash().unpack()
}
pub fn proof_of(t: &Tree, keys: &[W32]) -> Vec<u8> {
    let mut k: Vec<H256> = keys.iter().map(|k| (*k).into()).collect();
    k.sort();
    k.dedup();
    t.merkle_proof(k.clone()).unwrap().compile(k).unwrap().0
}

#[derive(Clone)]
pub struct Terms {
    pub flags: u8,
    pub royalty: u16,
    pub price: u128,
    pub currency: W32,
    pub dna: W32,
}
pub fn terms(flags: u8) -> Terms {
    Terms { flags, royalty: 0, price: 0, currency: ZERO, dna: ZERO }
}
impl Terms {
    pub fn bytes(&self) -> Vec<u8> {
        [&[self.flags][..], &self.royalty.to_le_bytes(), &self.price.to_le_bytes(), &self.currency, &self.dna].concat()
    }
    pub fn rules(&self) -> [u8; 3] {
        let r = self.royalty.to_le_bytes();
        [self.flags & 30, r[0], r[1]]
    }
}

#[derive(Clone)]
pub struct Event {
    pub id: W32,
    pub org: W32,
    pub iss: W32,
    pub from: W32,
    pub max: u32,
    pub issued: u32,
    pub meta: W32,
    pub terms: Terms,
    pub gone: W32,
}
impl Event {
    pub fn key(&self) -> W32 {
        h(&[&[1], &self.id])
    }
    pub fn fields(&self) -> Vec<u8> {
        let f = [&self.org[..], &self.iss, &self.from, &self.max.to_le_bytes(), &self.issued.to_le_bytes(), &self.meta, &self.terms.bytes()].concat();
        assert_eq!(f.len(), 219);
        f
    }
    pub fn exported(&self, dest: &W32) -> W32 {
        h(&[b"X", dest, &self.fields()])
    }
    pub fn value(&self) -> W32 {
        if self.gone == ZERO { h(&[&self.fields()]) } else { self.exported(&self.gone) }
    }
    pub fn read(&self) -> Vec<u8> {
        [&self.fields()[..], &self.gone].concat()
    }
}

#[derive(Clone)]
pub struct Badge {
    pub id: W32,
    pub n: u32,
    pub owner: W32,
    pub content: W32,
    pub seq: u32,
    pub rules: [u8; 3],
    pub listing: W32,
}
impl Badge {
    pub fn key(&self) -> W32 {
        h(&[&[2], &self.id, &self.n.to_le_bytes()])
    }
    pub fn value(&self) -> W32 {
        h(&[&self.owner, &self.content, &self.seq.to_le_bytes(), &self.rules, &self.listing])
    }
    pub fn exported(&self, dest: &W32) -> W32 {
        h(&[b"x", dest, &self.owner, &self.content, &self.rules])
    }
    pub fn head(&self) -> Vec<u8> {
        [&self.id[..], &self.n.to_le_bytes(), &self.content, &self.seq.to_le_bytes(), &self.rules].concat()
    }
    /// The same badge with another owner, `seq + 1` and no listing.
    pub fn to(&self, owner: W32) -> Badge {
        Badge { owner, seq: self.seq.wrapping_add(1), listing: ZERO, ..self.clone() }
    }
    /// The same badge, for sale.
    pub fn at(&self, s: &Sale) -> Badge {
        Badge { listing: s.value(), ..self.clone() }
    }
}

#[derive(Clone)]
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
    pub fn value(&self) -> W32 {
        h(&[&self.bytes()])
    }
}

/// The bytes of one action and the value each entry has after it.
#[derive(Clone)]
pub struct Act {
    pub f: Vec<u8>,
    pub ch: Vec<(W32, W32)>,
}

pub enum Key {
    Secp(Privkey),
    Pass(SigningKey),
}
impl Key {
    pub fn secp(n: u8) -> Key {
        Key::Secp(Privkey::from_slice(&[n; 32]))
    }
    pub fn pass(n: u8) -> Key {
        Key::Pass(SigningKey::from_slice(&[n; 32]).unwrap())
    }
    fn xy(k: &SigningKey) -> Vec<u8> {
        k.verifying_key().to_encoded_point(false).as_bytes()[1..].to_vec()
    }
    fn alg_hash(&self) -> (u8, Vec<u8>) {
        match self {
            Key::Secp(k) => (0, h(&[&k.pubkey().unwrap().serialize()])[..20].to_vec()),
            Key::Pass(k) => (1, h(&[&Key::xy(k)])[..20].to_vec()),
        }
    }
    pub fn owner(&self) -> W32 {
        let (a, k) = self.alg_hash();
        h(&[b"k", &[a], &k])
    }
    /// The auth field for `text`, with `until`.
    pub fn sign(&self, text: &str, until: u64) -> Vec<u8> {
        let (alg, kh) = self.alg_hash();
        let mut o = [&[alg][..], &until.to_le_bytes(), &kh].concat();
        match self {
            Key::Secp(k) => {
                let d = h(&[b"Nervos Message:", text.as_bytes()]);
                o.extend(k.sign_recoverable(&Hash::from(d)).unwrap().serialize());
            }
            Key::Pass(k) => {
                let mut ad = vec![7u8; 37];
                ad[32] = 5;
                let cd = format!("{{\"type\":\"webauthn.get\",\"challenge\":\"{}\",\"origin\":\"https://x.test\"}}", b64(text.as_bytes()));
                let digest = Sha256::digest([&ad[..], &Sha256::digest(cd.as_bytes())].concat());
                let s: Signature = k.sign_prehash(&digest).unwrap();
                o.extend((ad.len() as u16).to_le_bytes());
                o.extend(&ad);
                o.extend((cd.len() as u16).to_le_bytes());
                o.extend(cd.as_bytes());
                o.extend(Key::xy(k));
                o.extend(s.to_bytes());
            }
        }
        o
    }
}
fn b64(b: &[u8]) -> String {
    let a = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
    let bits: Vec<u8> = b.iter().flat_map(|x| (0..8).rev().map(move |i| x >> i & 1)).collect();
    bits.chunks(6).map(|c| a[(0..6).fold(0, |v, i| v << 1 | *c.get(i).unwrap_or(&0) as usize)] as char).collect()
}
pub fn hx(v: &W32) -> String {
    let s: String = v.iter().map(|b| format!("{b:02x}")).collect();
    format!("{} {}", &s[..32], &s[32..])
}

pub type Out = (CellOutput, Bytes);
pub fn pays(lock: &Script, amount: u64) -> Out {
    (CellOutput::new_builder().capacity(amount.pack()).lock(lock.clone()).build(), Bytes::new())
}

/// What differs from the plain transaction. The shard is output 0 and `outs` start at 1.
#[derive(Default, Clone)]
pub struct Opt {
    pub outs: Vec<Out>,
    /// Header deps, by timestamp in seconds.
    pub headers: Vec<u64>,
    /// The timestamp of the block that holds the shard input, put among the header deps.
    pub born: Option<u64>,
    pub since: u64,
    pub heat: u8,
    pub heat_out: Option<u8>,
    /// Shannons missing from the shard output.
    pub less: u64,
    pub version: Option<u8>,
    pub proof: Option<Vec<u8>>,
    pub root_after: Option<W32>,
    /// The witness is padded to this length in its `lock` field.
    pub witness_len: Option<usize>,
    pub shard_lock: Option<Script>,
    pub shard_type: Option<Option<Script>>,
    pub shard_twice: bool,
    pub extra_input: Option<Script>,
    pub deps: Vec<OutPoint>,
}
pub fn outs(o: &[Out]) -> Opt {
    Opt { outs: o.to_vec(), ..Default::default() }
}

pub struct World {
    pub ctx: Context,
    pub t: Tree,
    pub any: OutPoint,
    pub guard: OutPoint,
    pub lock: Script,
    pub ty: Script,
    pub alice: Script,
    pub bob: Script,
    pub carol: Script,
    pub libs: Vec<OutPoint>,
}
impl World {
    pub fn new() -> World {
        let mut ctx = Context::default();
        let bin = std::env::var("GUARD_BIN").unwrap_or("../guard/target/riscv64imac-unknown-none-elf/release/badge-guard".into());
        let any = ctx.deploy_cell(ALWAYS_SUCCESS.clone());
        let guard = ctx.deploy_cell(std::fs::read(bin).expect("build the guard first").into());
        let libs = ["ckb-auth.bin", "auth_libecc.bin"].iter().map(|f| ctx.deploy_cell(std::fs::read(format!("../tests/deps/{f}")).unwrap().into())).collect();
        let lock = ctx.build_script_with_hash_type(&guard, ScriptHashType::Data2, Bytes::new()).unwrap();
        let mut w = World { t: Tree::default(), alice: lock.clone(), bob: lock.clone(), carol: lock.clone(), ty: lock.clone(), ctx, any, guard, lock, libs };
        (w.alice, w.bob, w.carol, w.ty) = (w.person(1), w.person(2), w.person(3), w.shard_type(9));
        w
    }
    pub fn person(&mut self, n: u8) -> Script {
        let any = self.any.clone();
        self.ctx.build_script(&any, vec![n].into()).unwrap()
    }
    /// The type of a shard, on the always-success code.
    pub fn shard_type(&mut self, id: u8) -> Script {
        let any = self.any.clone();
        let args = [&[id; 32][..], self.lock.code_hash().as_slice()].concat();
        self.ctx.build_script_with_hash_type(&any, ScriptHashType::Data2, args.into()).unwrap()
    }
    pub fn me(&self) -> W32 {
        hash(&self.ty)
    }
    pub fn set(&mut self, k: W32, v: W32) {
        self.t.update(k.into(), v.into()).unwrap();
    }
    pub fn get(&self, k: W32) -> W32 {
        w32(&self.t.get(&k.into()).unwrap())
    }
    /// An event of alice, with carol as its issuer, already in the tree. One for each `flags`.
    pub fn event(&mut self, terms: Terms) -> Event {
        let e = Event { id: h(&[b"some event", &[terms.flags]]), org: hash(&self.alice), iss: hash(&self.carol), from: ZERO, max: 10, issued: 0, meta: [3; 32], terms, gone: ZERO };
        self.set(e.key(), e.value());
        e
    }
    /// A badge of `e` in the tree, as if issued.
    pub fn badge(&mut self, e: &mut Event, owner: W32) -> Badge {
        e.issued += 1;
        self.set(e.key(), e.value());
        let b = Badge { id: e.id, n: e.issued, owner, content: [e.issued as u8; 32], seq: 0, rules: e.terms.rules(), listing: ZERO };
        self.set(b.key(), b.value());
        b
    }

    pub fn text(&self, action: &str, b: &Badge, lines: &str, until: u64) -> String {
        let u = if until == 0 { "no limit".into() } else { until.to_string() };
        format!("CKB badge shard\naction: {action}\nnumber: {}\nseq: {}\n{lines}send before: {u}\nevent: {}\nshard: {}", b.n, b.seq, hx(&b.id), hx(&self.me()))
    }

    // One builder for each action. Each writes what it is told: a test makes one thing wrong.
    pub fn create(&self, actor: &Script, iss: W32, max: u32, terms: &Terms, len: u32, data: &[u8]) -> (Act, Event) {
        let org = hash(actor);
        let e = Event { id: h(&[b"e", &org, &[5; 32]]), org, iss, from: ZERO, max, issued: 0, meta: h(&[data]), terms: terms.clone(), gone: ZERO };
        let f = [&[1u8][..], &[5; 32], &iss, &max.to_le_bytes(), &terms.bytes(), &len.to_le_bytes(), data].concat();
        (Act { f, ch: vec![(e.key(), e.value())] }, e)
    }
    pub fn issue(&self, e: &Event, to: &[W32]) -> Act {
        let mut f = [&[2u8][..], &e.id, &e.fields(), &(to.len() as u16).to_le_bytes()].concat();
        let after = Event { issued: e.issued.wrapping_add(to.len() as u32), ..e.clone() };
        let mut ch = vec![(e.key(), after.value())];
        for (k, owner) in to.iter().enumerate() {
            let n = e.issued.wrapping_add(1 + k as u32);
            let b = Badge { id: e.id, n, owner: *owner, content: [n as u8; 32], seq: 0, rules: e.terms.rules(), listing: ZERO };
            f.extend([&owner[..], &b.content, &[0]].concat());
            ch.push((b.key(), b.value()));
        }
        Act { f, ch }
    }
    /// Actions 3, 4, 5, 7 and 10: head, old listing, the action's own field, auth.
    pub fn owner_act(&self, code: u8, b: &Badge, extra: &[u8], auth: &[u8], after: W32) -> Act {
        Act { f: [&[code][..], &b.head(), &b.listing, extra, auth].concat(), ch: vec![(b.key(), after)] }
    }
    pub fn fill(&self, b: &Badge, s: &Sale, to: W32, header: u32, pay: u32, royalty: Option<(&Event, u32)>) -> Act {
        let mut f = [&[6u8][..], &b.head(), &b.owner, &s.bytes(), &to, &header.to_le_bytes(), &pay.to_le_bytes()].concat();
        let mut ch = vec![(b.key(), b.to(to).value())];
        if let Some((e, i)) = royalty {
            f.extend(e.read());
            f.extend(i.to_le_bytes());
            ch.push((e.key(), e.value()));
        }
        Act { f, ch }
    }
    pub fn mint(&self, e: &Event, to: W32, content: W32, hashes: &[W32], pay: u32) -> Act {
        let n = e.issued + 1;
        let b = Badge { id: e.id, n, owner: to, content, seq: 0, rules: e.terms.rules(), listing: ZERO };
        let f = [&[8u8][..], &e.id, &e.fields(), &to, &content, &[hashes.len() as u8], &hashes.concat(), &pay.to_le_bytes()].concat();
        Act { f, ch: vec![(e.key(), Event { issued: n, ..e.clone() }.value()), (b.key(), b.value())] }
    }
    pub fn export_event(&self, e: &Event, dest: W32) -> Act {
        Act { f: [&[11u8][..], &e.id, &e.fields(), &dest].concat(), ch: vec![(e.key(), e.exported(&dest))] }
    }
    pub fn import_event(&self, old: &Event, src: &Other, dep: u32) -> Act {
        let e = Event { id: h(&[b"i", &src.hash(), &old.id]), from: src.hash(), gone: ZERO, ..old.clone() };
        let p = proof_of(&src.t, &[old.key()]);
        let f = [&[12u8][..], &old.id, &src.hash(), &dep.to_le_bytes(), &old.fields(), &(p.len() as u32).to_le_bytes(), &p].concat();
        Act { f, ch: vec![(e.key(), e.value())] }
    }
    /// `e` is the event as it is here, `old` the badge as it was in `src`.
    pub fn import_badge(&self, e: &Event, old: &Badge, src: &Other, dep: u32, hashes: &[W32]) -> Act {
        let p = proof_of(&src.t, &[old.key()]);
        let b = Badge { id: e.id, seq: 0, listing: ZERO, ..old.clone() };
        let f = [&[13u8][..], &old.id, &e.read(), &old.n.to_le_bytes(), &old.owner, &old.content, &[hashes.len() as u8], &hashes.concat(), &dep.to_le_bytes(), &(p.len() as u32).to_le_bytes(), &p].concat();
        Act { f, ch: vec![(e.key(), e.value()), (b.key(), b.value())] }
    }
    pub fn hand_over(&self, e: &Event, org: W32, iss: W32, index: u32) -> Act {
        let f = [&[14u8][..], &e.id, &e.read(), &org, &iss, &index.to_le_bytes()].concat();
        Act { f, ch: vec![(e.key(), Event { org, iss, ..e.clone() }.value())] }
    }
    pub fn revoke(&self, b: &Badge, e: &Event) -> Act {
        let f = [&[15u8][..], &b.head(), &b.owner, &b.listing, &e.read()].concat();
        Act { f, ch: vec![(b.key(), [0xfe; 32]), (e.key(), e.value())] }
    }
    pub fn amend(&self, b: &Badge, owner: W32, content: W32, e: &Event) -> Act {
        let f = [&[16u8][..], &b.head(), &b.owner, &b.listing, &owner, &content, &e.read()].concat();
        let after = Badge { content, ..b.to(owner) };
        Act { f, ch: vec![(b.key(), after.value()), (e.key(), e.value())] }
    }

    /// One transaction. The tree moves on when it is accepted, and stays when it is refused.
    pub fn run(&mut self, actor: &Script, acts: &[Act], o: Opt) -> Result<u64, String> {
        let old_root = w32(self.t.root());
        let keys: Vec<W32> = acts.iter().flat_map(|a| a.ch.iter().map(|c| c.0)).collect();
        let proof = o.proof.clone().unwrap_or_else(|| proof_of(&self.t, &keys));
        let undo: Vec<(W32, W32)> = keys.iter().map(|k| (*k, self.get(*k))).collect();
        for (k, v) in acts.iter().flat_map(|a| a.ch.clone()) {
            self.set(k, v);
        }
        let new_root = o.root_after.unwrap_or(w32(self.t.root()));
        let body = [&(acts.len() as u16).to_le_bytes()[..], &acts.iter().flat_map(|a| a.f.clone()).collect::<Vec<_>>(), &proof].concat();
        let r = self.send(actor, old_root, new_root, body, &o);
        if r.is_err() {
            for (k, v) in undo {
                self.set(k, v);
            }
        }
        r
    }
    pub fn send(&mut self, actor: &Script, old_root: W32, new_root: W32, body: Vec<u8>, o: &Opt) -> Result<u64, String> {
        let rested = if o.since >> 56 == 0x80 { (o.since & (u64::MAX >> 8)).min(255) as i32 } else { 0 };
        let heat = ((o.heat as i32 - 2 * rested).max(0) + 1).min(255);
        let toll = if heat > 16 { 100_000u64 << (heat - 16).min(40) } else { 0 };
        let data = |r: &W32, heat: u8, v: u8| -> Bytes { [&[v][..], r, &[heat]].concat().into() };
        let v = o.version.unwrap_or(3);
        let lock = o.shard_lock.clone().unwrap_or(self.lock.clone());
        let ty = o.shard_type.clone().unwrap_or(Some(self.ty.clone()));
        let cell = |c: u64| CellOutput::new_builder().capacity(c.pack()).lock(lock.clone()).type_(ty.clone().pack()).build();
        let shard = self.ctx.create_cell(cell(CAP), data(&old_root, o.heat, v));
        let mut tx = TransactionBuilder::default().input(CellInput::new_builder().previous_output(shard.clone()).since(o.since.pack()).build());
        let mut locks = vec![actor.clone()];
        locks.extend(o.extra_input.clone());
        for l in &locks {
            let (c, d) = pays(l, 10_000_000 * CKB);
            tx = tx.input(CellInput::new_builder().previous_output(self.ctx.create_cell(c, d)).build());
        }
        if o.shard_twice {
            tx = tx.input(CellInput::new_builder().previous_output(self.ctx.create_cell(cell(CAP), data(&old_root, 0, v))).build());
        }
        tx = tx.output(cell(CAP + toll - o.less)).output_data(data(&new_root, o.heat_out.unwrap_or(heat as u8), v).pack());
        for (c, d) in &o.outs {
            tx = tx.output(c.clone()).output_data(d.pack());
        }
        for (i, s) in o.headers.iter().chain(o.born.iter()).enumerate() {
            let hd = HeaderBuilder::default().timestamp((s * 1000 + 999).pack()).number((100 + i as u64).pack()).build();
            self.ctx.insert_header(hd.clone());
            tx = tx.header_dep(hd.hash());
            if i == o.headers.len() {
                self.ctx.link_cell_with_block(shard.clone(), hd.hash(), 0);
            }
        }
        for d in o.deps.iter().chain(&self.libs) {
            tx = tx.cell_dep(CellDep::new_builder().out_point(d.clone()).build());
        }
        let wa = |pad: Option<usize>| WitnessArgs::new_builder().lock(pad.map(|n| Bytes::from(vec![1; n])).pack()).output_type(Some(Bytes::from(body.clone())).pack()).build().as_bytes();
        let w = match o.witness_len {
            None => wa(None),
            Some(n) => {
                let w = wa(Some(n - wa(Some(0)).len()));
                assert_eq!(w.len(), n);
                w
            }
        };
        let tx = self.ctx.complete_tx(tx.witness(w.pack()).build());
        self.ctx.verify_tx(&tx, 3_500_000_000).map_err(|e| format!("{e}"))
    }
    #[track_caller]
    pub fn ok(&mut self, actor: &Script, acts: &[Act], o: Opt) -> u64 {
        self.run(actor, acts, o).expect("should be accepted")
    }
    #[track_caller]
    pub fn no(&mut self, code: i8, actor: &Script, acts: &[Act], o: Opt) {
        let e = self.run(actor, acts, o).expect_err(&format!("should be refused with {code}"));
        assert!(e.contains(&format!("error code {code} ")), "expected {code}, got: {e}");
    }
}

/// Another shard, whose cell is given as a dep.
pub struct Other {
    pub t: Tree,
    pub script: Script,
}
impl Other {
    pub fn new(w: &mut World, id: u8) -> Other {
        Other { t: Tree::default(), script: w.shard_type(id) }
    }
    pub fn hash(&self) -> W32 {
        hash(&self.script)
    }
    pub fn set(&mut self, k: W32, v: W32) {
        self.t.update(k.into(), v.into()).unwrap();
    }
    pub fn cell(&self, w: &mut World, version: u8) -> OutPoint {
        let c = CellOutput::new_builder().capacity(CAP.pack()).lock(w.lock.clone()).type_(Some(self.script.clone()).pack()).build();
        w.ctx.create_cell(c, [&[version][..], self.t.root().as_slice(), &[1]].concat().into())
    }
}
