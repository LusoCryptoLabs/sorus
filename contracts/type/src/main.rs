//! Badge shard, version 3: the type script of the shard cell. The rules are in SPEC.md.
//!
//! Args are type_id(32) | guard_code_hash(32), hash type data2 (type in the `upgradable` build).
//! The cell's lock must be the guard, written apart from this script, which checks the same
//! rules. There is no owner key and no admin.
//!
//! The witness of the shard input, output_type field: n u16 | n actions | one tree proof.
//! Every action gives the entries it touches with their value before and after; the proof ties
//! the first values to the input's root and the last ones to the output's.

#![no_std]
#![no_main]

use alloc::vec;
use alloc::vec::Vec;
use blake2b_ref::{Blake2b, Blake2bBuilder};
use ckb_std::ckb_constants::Source;
use ckb_std::ckb_types::packed::WitnessArgsReader;
use ckb_std::ckb_types::prelude::*;
use ckb_std::error::SysError;
use ckb_std::high_level::{
    load_cell_capacity, load_cell_data, load_cell_lock, load_cell_lock_hash,
    load_cell_type, load_cell_type_hash, load_header, load_script, load_script_hash,
};
use ckb_std::syscalls;
use sparse_merkle_tree::{traits::Hasher, CompiledMerkleProof, H256};

ckb_std::entry!(program_entry);
ckb_std::default_alloc!(4096, 2097152, 64);

mod atomics;

/// How the shard's scripts must be referenced: data2 (4), fixed code. The `upgradable` build,
/// for testnet only, takes type (1) instead: the code cell's type id, replaceable in place by
/// whoever holds that cell.
#[cfg(not(feature = "upgradable"))]
const HASH_TYPE: u8 = 4;
#[cfg(feature = "upgradable")]
const HASH_TYPE: u8 = 1;
const DATA_LEN: usize = 34;
const VERSION: u8 = 3;
const ACTOR: u8 = 0xff; // in an auth field: the owner is the actor
const HEAT_FREE: u8 = 16;
const COOL_PER_BLOCK: u8 = 2;
const TOLL_BASE: u64 = 100_000; // 0.001 CKB
const TOLL_MAX_STEPS: u8 = 40; // 0.001 CKB * 2^40 is about 1.1 billion CKB
const MAX_ISSUE: usize = 32;
const MAX_ACTIONS: usize = 32;
const MAX_EVENT_DATA: usize = 65536;
const MAX_WITNESS: usize = 500_000; // what the heap below holds three times
const BURNED: [u8; 32] = [0xff; 32];
const REVOKED: [u8; 32] = [0xfe; 32];
// flags of an event's terms; all but OPEN go into each badge
const OPEN: u8 = 1;
const BOUND: u8 = 2;
const REVOCABLE: u8 = 4;
const RECOVERABLE: u8 = 8;
const MUTABLE: u8 = 16;
const ALL_FLAGS: u8 = 31;
const MAX_ROYALTY: u16 = 5000; // of 10000
const PRICE_LIMIT: u128 = 1 << 96; // so that price * u32 and price * 10000 fit in u128

#[repr(i8)]
enum Error {
    IndexOutOfBound = 1,
    ItemMissing = 2,
    LengthNotEnough = 3,
    Encoding = 4,
    BadArgs = 10,
    TypeId = 11,
    Arity = 12,
    BadGenesis = 13,
    BadData = 14,
    NoWitness = 15,
    BadAction = 16,
    NoActor = 17,
    MixedActors = 18,
    LockChanged = 19,
    CapacityShrank = 20,
    BadOldRoot = 21,
    BadNewRoot = 22,
    BadMax = 23,
    CapExceeded = 24,
    BadCount = 25,
    ZeroOwner = 26,
    BadPayment = 27,
    NoDestroy = 28,
    BadProof = 30,
    BadEventData = 31,
    BadTerms = 32,
    NotOpen = 33,
    BadContent = 34,
    BadAuth = 35,
    NoAuthCode = 36,
    BadSignature = 37,
    BadSequence = 38,
    BadHeat = 39,
    TooHot = 40,
    TollNotPaid = 41,
    BadDestination = 42,
    BadPasskey = 43,
    Expired = 44,
    Bound = 45,
    BadSale = 46,
    OtherBuyer = 47,
    NoHeader = 48,
    BadSource = 49,
    NotOrganizer = 58,
    NoPower = 59,
}

impl From<SysError> for Error {
    fn from(e: SysError) -> Self {
        match e {
            SysError::IndexOutOfBound => Error::IndexOutOfBound,
            SysError::ItemMissing => Error::ItemMissing,
            SysError::LengthNotEnough(_) => Error::LengthNotEnough,
            _ => Error::Encoding,
        }
    }
}

fn program_entry() -> i8 {
    match main() {
        Ok(()) => 0,
        Err(e) => e as i8,
    }
}

struct CkbBlake2b(Blake2b);
impl Default for CkbBlake2b {
    fn default() -> Self {
        CkbBlake2b(Blake2bBuilder::new(32).personal(b"ckb-default-hash").build())
    }
}
impl Hasher for CkbBlake2b {
    fn write_h256(&mut self, h: &H256) {
        self.0.update(h.as_slice());
    }
    fn write_byte(&mut self, b: u8) {
        self.0.update(&[b]);
    }
    fn finish(self) -> H256 {
        let mut out = [0u8; 32];
        self.0.finalize(&mut out);
        out.into()
    }
}

fn h(parts: &[&[u8]]) -> [u8; 32] {
    let mut out = [0u8; 32];
    let mut b = Blake2bBuilder::new(32).personal(b"ckb-default-hash").build();
    for p in parts {
        b.update(p);
    }
    b.finalize(&mut out);
    out
}

fn present(i: usize, s: Source) -> bool {
    let mut b = [0u8; 0];
    matches!(syscalls::load_cell(&mut b, 0, i, s), Ok(_) | Err(SysError::LengthNotEnough(_)))
}

/// Reader over the action bytes.
struct R<'a> {
    b: &'a [u8],
    p: usize,
}
impl<'a> R<'a> {
    fn take(&mut self, n: usize) -> Result<&'a [u8], Error> {
        let end = self.p.checked_add(n).ok_or(Error::BadAction)?;
        if end > self.b.len() {
            return Err(Error::BadAction);
        }
        let s = &self.b[self.p..end];
        self.p = end;
        Ok(s)
    }
    fn h32(&mut self) -> Result<[u8; 32], Error> {
        let mut o = [0u8; 32];
        o.copy_from_slice(self.take(32)?);
        Ok(o)
    }
    fn u8(&mut self) -> Result<u8, Error> {
        Ok(self.take(1)?[0])
    }
    fn u16(&mut self) -> Result<u16, Error> {
        let s = self.take(2)?;
        Ok(u16::from_le_bytes([s[0], s[1]]))
    }
    fn u32(&mut self) -> Result<u32, Error> {
        let s = self.take(4)?;
        Ok(u32::from_le_bytes([s[0], s[1], s[2], s[3]]))
    }
    fn u64(&mut self) -> Result<u64, Error> {
        let mut o = [0u8; 8];
        o.copy_from_slice(self.take(8)?);
        Ok(u64::from_le_bytes(o))
    }
    fn u128(&mut self) -> Result<u128, Error> {
        let mut o = [0u8; 16];
        o.copy_from_slice(self.take(16)?);
        Ok(u128::from_le_bytes(o))
    }
    fn rest(&mut self) -> &'a [u8] {
        let s = &self.b[self.p..];
        self.p = self.b.len();
        s
    }
}

const ZERO: [u8; 32] = [0u8; 32];
fn event_key(id: &[u8; 32]) -> [u8; 32] {
    h(&[&[1u8], id])
}
fn badge_key(id: &[u8; 32], n: u32) -> [u8; 32] {
    h(&[&[2u8], id, &n.to_le_bytes()])
}
/// What a badge keeps from its event for life.
#[derive(Clone, Copy, PartialEq)]
struct Rules {
    flags: u8,
    royalty: u16,
}
impl Rules {
    fn bytes(&self) -> [u8; 3] {
        let r = self.royalty.to_le_bytes();
        [self.flags, r[0], r[1]]
    }
    fn has(&self, flag: u8) -> bool {
        self.flags & flag != 0
    }
}
fn rules_ok(flags: u8, royalty: u16) -> Result<Rules, Error> {
    let rules = Rules { flags, royalty };
    if flags & !(ALL_FLAGS ^ OPEN) != 0 || royalty > MAX_ROYALTY || (rules.has(BOUND) && royalty != 0) {
        return Err(Error::BadTerms);
    }
    Ok(rules)
}
struct Terms<'a> {
    raw: &'a [u8],
    open: bool,
    rules: Rules,
    price: u128,
    currency: [u8; 32],
    dna_root: [u8; 32],
}
/// flags u8 | royalty u16 | price u128 | currency(32) | dna_root(32)
fn read_terms<'a>(r: &mut R<'a>) -> Result<Terms<'a>, Error> {
    let from = r.p;
    let flags = r.u8()?;
    let royalty = r.u16()?;
    let price = r.u128()?;
    let currency = r.h32()?;
    let dna_root = r.h32()?;
    let open = flags & OPEN != 0;
    if price >= PRICE_LIMIT || (!open && price != 0) || (price == 0 && currency != ZERO) {
        return Err(Error::BadTerms);
    }
    let rules = rules_ok(flags & !OPEN, royalty)?;
    if rules.has(MUTABLE) && dna_root != ZERO {
        return Err(Error::BadTerms);
    }
    Ok(Terms { raw: &r.b[from..r.p], open, rules, price, currency, dna_root })
}

/// An event as its entry holds it.
struct Event<'a> {
    organizer: [u8; 32],
    /// Zero, or a second owner that may issue and nothing else.
    issuer: [u8; 32],
    from: [u8; 32],
    max: u32,
    issued: u32,
    meta: [u8; 32],
    terms: Terms<'a>,
}
impl<'a> Event<'a> {
    fn read(r: &mut R<'a>) -> Result<Self, Error> {
        Ok(Event { organizer: r.h32()?, issuer: r.h32()?, from: r.h32()?, max: r.u32()?, issued: r.u32()?, meta: r.h32()?, terms: read_terms(r)? })
    }
    fn organized_by(&self, me: &[u8; 32]) -> Result<(), Error> {
        if self.organizer != *me {
            return Err(Error::NotOrganizer);
        }
        Ok(())
    }
    fn hash(&self, head: &[&[u8]]) -> [u8; 32] {
        let (max, issued) = (self.max.to_le_bytes(), self.issued.to_le_bytes());
        let mut parts = head.to_vec();
        parts.extend_from_slice(&[&self.organizer, &self.issuer, &self.from, &max, &issued, &self.meta, self.terms.raw]);
        h(&parts)
    }
    fn value(&self) -> [u8; 32] {
        self.hash(&[])
    }
    /// An event that left for `dest`: nothing more is issued or minted here.
    fn exported(&self, dest: &[u8; 32]) -> [u8; 32] {
        self.hash(&[b"X", dest])
    }
    /// Reads an event that may have left: its fields, then where to (zero while it is here).
    /// Returns the entry's value too.
    fn wherever(r: &mut R<'a>) -> Result<(Self, [u8; 32], [u8; 32]), Error> {
        let e = Self::read(r)?;
        let gone = r.h32()?;
        let v = e.entry(&gone);
        Ok((e, gone, v))
    }
    fn entry(&self, gone: &[u8; 32]) -> [u8; 32] {
        if *gone == ZERO { self.value() } else { self.exported(gone) }
    }
    /// The same, for the event of badge `b`, whose rules it must have.
    fn of(r: &mut R<'a>, b: &Badge) -> Result<(Self, Change), Error> {
        let (e, _, v) = Self::wherever(r)?;
        if e.terms.rules != b.rules {
            return Err(Error::BadTerms);
        }
        Ok((e, (event_key(&b.id), v, v)))
    }
}

/// Read `plen | plen hashes` and check `content` against the event's commitment for `number`.
/// `free` says whether the caller may pick any content when there is no commitment.
fn check_content(r: &mut R, e: &Event, number: u32, content: &[u8; 32], free: bool) -> Result<(), Error> {
    let t = &e.terms;
    let plen = r.u8()? as u32;
    // one depth for the whole event, so that a number has one place in the tree
    let depth = if t.dna_root == ZERO { 0 } else { 32 - e.max.saturating_sub(1).leading_zeros() };
    if plen != depth {
        return Err(Error::BadContent);
    }
    let mut cur = h(&[&[0u8], &number.to_le_bytes(), content]);
    let mut pos = number.wrapping_sub(1);
    for _ in 0..plen {
        let sib = r.h32()?;
        cur = if pos & 1 == 0 { h(&[&[1u8], &cur, &sib]) } else { h(&[&[1u8], &sib, &cur]) };
        pos >>= 1;
    }
    if t.dna_root == ZERO {
        if !free && content != &ZERO {
            return Err(Error::BadContent);
        }
        return Ok(());
    }
    if cur != t.dna_root {
        return Err(Error::BadContent);
    }
    Ok(())
}

/// Output `i` pays `amount` of `currency` to `to`: that lock, and either plain CKB (no type, no
/// data) or a cell of that token with exactly its amount as data. Indexes go up through the
/// transaction, so an output pays once.
fn pay(last: &mut Option<usize>, i: usize, to: &[u8; 32], currency: &[u8; 32], amount: u128) -> Result<(), Error> {
    if last.map(|l| i <= l).unwrap_or(false) {
        return Err(Error::BadPayment);
    }
    *last = Some(i);
    if load_cell_lock_hash(i, Source::Output).map_err(|_| Error::BadPayment)? != *to {
        return Err(Error::BadPayment);
    }
    let mut data = [0u8; 16];
    let len = match syscalls::load_cell_data(&mut data, 0, i, Source::Output) {
        Ok(n) | Err(SysError::LengthNotEnough(n)) => n,
        Err(_) => return Err(Error::BadPayment),
    };
    let got = match load_cell_type_hash(i, Source::Output).map_err(|_| Error::BadPayment)? {
        None if *currency == ZERO && len == 0 => load_cell_capacity(i, Source::Output)? as u128,
        Some(t) if *currency != ZERO && t == *currency && len == 16 => u128::from_le_bytes(data),
        _ => return Err(Error::BadPayment),
    };
    if got < amount {
        return Err(Error::BadPayment);
    }
    Ok(())
}

/// A badge as an action names it, with its value now.
struct Badge {
    id: [u8; 32],
    number: u32,
    content: [u8; 32],
    seq: u32,
    rules: Rules,
}
impl Badge {
    fn read(r: &mut R) -> Result<Self, Error> {
        let (id, number, content, seq) = (r.h32()?, r.u32()?, r.h32()?, r.u32()?);
        let rules = rules_ok(r.u8()?, r.u16()?)?;
        Ok(Badge { id, number, content, seq, rules })
    }
    /// For the actions a bound badge cannot do.
    fn free(self) -> Result<Self, Error> {
        if self.rules.has(BOUND) {
            return Err(Error::Bound);
        }
        Ok(self)
    }
    fn next(&self) -> Result<u32, Error> {
        self.seq.checked_add(1).ok_or(Error::BadAction)
    }
    /// Its value under this owner, with this listing (zero when it is not for sale).
    fn value(&self, owner: &[u8; 32], listing: &[u8; 32]) -> [u8; 32] {
        badge_value(owner, &self.content, self.seq, &self.rules, listing)
    }
    /// The badge entry going from this owner and listing to another value.
    fn change(&self, owner: &[u8; 32], listing: &[u8; 32], after: [u8; 32]) -> Change {
        (badge_key(&self.id, self.number), self.value(owner, listing), after)
    }
    /// The next `seq`, under `to`, with a new listing or none.
    fn moved(&self, owner: &[u8; 32], listing: &[u8; 32], to: &[u8; 32], new_listing: &[u8; 32]) -> Result<Change, Error> {
        Ok(self.change(owner, listing, badge_value(to, &self.content, self.next()?, &self.rules, new_listing)))
    }
}
fn badge_value(owner: &[u8; 32], content: &[u8; 32], seq: u32, rules: &Rules, listing: &[u8; 32]) -> [u8; 32] {
    h(&[owner, content, &seq.to_le_bytes(), &rules.bytes(), listing])
}
/// A badge that left for `dest`: nothing here can move it again.
fn exported_badge(dest: &[u8; 32], owner: &[u8; 32], content: &[u8; 32], rules: &Rules) -> [u8; 32] {
    h(&[b"x", dest, owner, content, &rules.bytes()])
}

/// pay_to(32) | only(32) | currency(32) | start u128 | end u128 | t0 u64 | t1 u64
struct Sale<'a> {
    raw: &'a [u8],
    pay_to: [u8; 32],
    only: [u8; 32],
    currency: [u8; 32],
    start: u128,
    end: u128,
    t0: u64,
    t1: u64,
}
impl<'a> Sale<'a> {
    fn read(r: &mut R<'a>) -> Result<Self, Error> {
        let from = r.p;
        let (pay_to, only, currency) = (r.h32()?, r.h32()?, r.h32()?);
        let (start, end, t0, t1) = (r.u128()?, r.u128()?, r.u64()?, r.u64()?);
        let fixed = start == end && t0 == 0 && t1 == 0;
        let falling = end < start && t0 < t1 && t1 - t0 < 1 << 32;
        if pay_to == ZERO || end == 0 || start >= PRICE_LIMIT || !(fixed || falling) {
            return Err(Error::BadSale);
        }
        Ok(Sale { raw: &r.b[from..r.p], pay_to, only, currency, start, end, t0, t1 })
    }
    fn falls(&self) -> bool {
        self.end < self.start
    }
    /// What a badge's value holds while it is listed so.
    fn listing(&self) -> [u8; 32] {
        h(&[self.raw])
    }
    /// The price at `t` seconds. (start - end) < 2^96 and the times are less than 2^32 apart.
    fn price_at(&self, t: u64) -> u128 {
        if t <= self.t0 {
            self.start
        } else if t >= self.t1 {
            self.end
        } else {
            self.start - (self.start - self.end) * (t - self.t0) as u128 / (self.t1 - self.t0) as u128
        }
    }
}

/// The time of a block, in whole seconds.
fn header_seconds(i: usize, s: Source) -> Result<u64, Error> {
    let header = load_header(i, s).map_err(|_| Error::NoHeader)?;
    let ms: u64 = header.raw().timestamp().unpack();
    Ok(ms / 1000)
}

/// Every sibling given as MergeWithZero (Q: count, base node, zero bits) must be one that a tree has
/// at that height: 1 <= count <= height, and bits only from height - count to height - 1. Walks the
/// proof as the library does, keeping heights alone; what else is wrong is the library's to refuse.
fn siblings_ok(proof: &[u8], leaves: usize) -> Result<(), Error> {
    let bad = Error::BadProof;
    let mut heights: Vec<usize> = Vec::new();
    let mut left = leaves;
    let mut r = R { b: proof, p: 0 };
    while r.p < proof.len() {
        let op = r.u8()?;
        if op == b'L' {
            left = left.checked_sub(1).ok_or(Error::BadProof)?;
            heights.push(0);
            continue;
        }
        if op == b'H' {
            heights.pop();
        }
        let Some(top) = heights.last_mut() else { return Err(bad) };
        let at = *top;
        if at > 255 {
            return Err(bad);
        }
        *top += match op {
            b'P' => {
                r.take(32).map_err(|_| Error::BadProof)?;
                1
            }
            b'Q' => {
                let q = r.take(65).map_err(|_| Error::BadProof)?;
                let (count, bits) = (q[0] as usize, &q[33..]);
                if count == 0 || count > at {
                    return Err(bad);
                }
                if (0..256).any(|i| bits[i / 8] >> (i % 8) & 1 == 1 && (i >= at || i < at - count)) {
                    return Err(bad);
                }
                1
            }
            b'H' => 1,
            b'O' => match r.u8().map_err(|_| Error::BadProof)? {
                0 => 256,
                n => n as usize,
            },
            _ => return Err(bad),
        };
    }
    Ok(())
}

/// The cell dep has the type of a shard as this one: same code, same hash type, same guard.
fn is_shard(dep: usize) -> Result<bool, Error> {
    let own = load_script()?;
    let Some(ty) = load_cell_type(dep, Source::CellDep)? else { return Ok(false) };
    let (mine, args) = (own.args().raw_data(), ty.args().raw_data());
    Ok(ty.code_hash().as_slice() == own.code_hash().as_slice()
        && ty.hash_type().as_slice() == own.hash_type().as_slice()
        && args.len() == 64
        && args[32..] == mine[32..])
}

/// Another shard, at cell dep `dep` with type hash `source`, holds `value` under `key` now.
fn held_by(own_type: &[u8; 32], source: &[u8; 32], dep: usize, proof: &[u8], key: [u8; 32], value: [u8; 32]) -> Result<(), Error> {
    if source == own_type || load_cell_type_hash(dep, Source::CellDep).map_err(|_| Error::BadSource)? != Some(*source) {
        return Err(Error::BadSource);
    }
    if !is_shard(dep)? {
        return Err(Error::BadSource);
    }
    let mut d = [0u8; DATA_LEN];
    match syscalls::load_cell_data(&mut d, 0, dep, Source::CellDep) {
        Ok(n) if n == DATA_LEN && d[0] == VERSION => {}
        _ => return Err(Error::BadSource),
    }
    let mut root = [0u8; 32];
    root.copy_from_slice(&d[1..33]);
    siblings_ok(proof, 1).map_err(|_| Error::BadSource)?;
    match CompiledMerkleProof(proof.to_vec()).verify::<CkbBlake2b>(&root.into(), vec![(key.into(), value.into())]) {
        Ok(true) => Ok(()),
        _ => Err(Error::BadSource),
    }
}

// ---- owners that are keys: no cell, they sign a text ----

/// The ckb-auth binary (data hash), live on mainnet and testnet; spawned to check signatures.
const AUTH: [u8; 32] = [
    0x24, 0xcb, 0xc0, 0x57, 0x6a, 0xfd, 0x0b, 0xb1, 0xe7, 0x38, 0x71, 0x36, 0x3d, 0x47, 0x24, 0xd5,
    0xa0, 0x9f, 0x42, 0x8c, 0x16, 0x09, 0x0a, 0x0f, 0x2c, 0xb7, 0x1d, 0xe6, 0xa4, 0x22, 0x13, 0x72,
];
const HEX: &[u8; 16] = b"0123456789abcdef";

/// Owner id of a key: H("k" | algorithm | key hash).
fn key_owner(alg: u8, pkh: &[u8]) -> [u8; 32] {
    h(&[b"k", &[alg], pkh])
}
fn push_hex(out: &mut Vec<u8>, b: &[u8]) {
    for x in b {
        out.push(HEX[(x >> 4) as usize]);
        out.push(HEX[(x & 15) as usize]);
    }
}
/// 32 bytes as two groups of 32 hex characters.
fn push_h32(out: &mut Vec<u8>, b: &[u8; 32]) {
    push_hex(out, &b[..16]);
    out.push(b' ');
    push_hex(out, &b[16..]);
}
fn push_dec(out: &mut Vec<u8>, mut n: u128) {
    let mut d = [0u8; 39];
    let mut i = 39;
    loop {
        i -= 1;
        d[i] = b'0' + (n % 10) as u8;
        n /= 10;
        if n == 0 {
            break;
        }
    }
    out.extend_from_slice(&d[i..]);
}
/// The text a key owner signs. `extra` are the lines of the action.
fn intent_text(action: &[u8], shard: &[u8; 32], b: &Badge, until: u64, extra: &[(&[u8], Vec<u8>)]) -> Vec<u8> {
    let mut t = Vec::with_capacity(700);
    t.extend_from_slice(b"CKB badge shard\naction: ");
    t.extend_from_slice(action);
    t.extend_from_slice(b"\nnumber: ");
    push_dec(&mut t, b.number as u128);
    t.extend_from_slice(b"\nseq: ");
    push_dec(&mut t, b.seq as u128);
    for (k, v) in extra {
        t.push(b'\n');
        t.extend_from_slice(k);
        t.extend_from_slice(b": ");
        t.extend_from_slice(v);
    }
    t.extend_from_slice(b"\nsend before: ");
    if until == 0 {
        t.extend_from_slice(b"no limit");
    } else {
        push_dec(&mut t, until as u128);
    }
    t.extend_from_slice(b"\nevent: ");
    push_h32(&mut t, &b.id);
    t.extend_from_slice(b"\nshard: ");
    push_h32(&mut t, shard);
    t
}
fn h32_text(b: &[u8; 32]) -> Vec<u8> {
    let mut v = Vec::with_capacity(65);
    push_h32(&mut v, b);
    v
}
fn dec_text(n: u128) -> Vec<u8> {
    let mut v = Vec::with_capacity(39);
    push_dec(&mut v, n);
    v
}
/// The P-256 verifier of ckb-auth (auth_libecc, data hash), live on mainnet and testnet with
/// the Cellula wallet; spawned to check passkey signatures.
const AUTH_R1: [u8; 32] = [
    0x6f, 0x38, 0x63, 0x54, 0x27, 0x99, 0xac, 0xc1, 0xaa, 0x85, 0x8f, 0x51, 0xce, 0xaa, 0x90, 0x19,
    0xe9, 0x16, 0xad, 0xc4, 0x92, 0x0f, 0x66, 0x58, 0xd0, 0x1f, 0xce, 0x29, 0xce, 0x85, 0x44, 0x54,
];
const B64: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
const CLIENT_DATA_HEAD: &[u8] = b"{\"type\":\"webauthn.get\",\"challenge\":\"";

fn sha256(parts: &[&[u8]]) -> [u8; 32] {
    use sha2::{Digest, Sha256};
    let mut s = Sha256::new();
    for p in parts {
        s.update(p);
    }
    s.finalize().into()
}
/// base64url without padding, as WebAuthn writes a challenge.
fn base64url(b: &[u8]) -> Vec<u8> {
    let mut out = Vec::with_capacity(b.len() * 4 / 3 + 3);
    for c in b.chunks(3) {
        let n = (c[0] as u32) << 16 | (*c.get(1).unwrap_or(&0) as u32) << 8 | *c.get(2).unwrap_or(&0) as u32;
        out.push(B64[(n >> 18) as usize & 63]);
        out.push(B64[(n >> 12) as usize & 63]);
        if c.len() > 1 {
            out.push(B64[(n >> 6) as usize & 63]);
        }
        if c.len() > 2 {
            out.push(B64[n as usize & 63]);
        }
    }
    out
}
fn spawn_check(code: &[u8; 32], alg: u8, sig: &[u8], digest: &[u8; 32], pkh: &[u8]) -> Result<(), Error> {
    let hexc = |b: &[u8]| {
        let mut v = Vec::with_capacity(b.len() * 2);
        push_hex(&mut v, b);
        alloc::ffi::CString::new(v).map_err(|_| Error::BadAuth)
    };
    let a = [hexc(&[alg])?, hexc(sig)?, hexc(digest)?, hexc(pkh)?];
    let argv = [a[0].as_c_str(), a[1].as_c_str(), a[2].as_c_str(), a[3].as_c_str()];
    let pid = ckb_std::high_level::spawn_cell(code, ckb_std::ckb_types::core::ScriptHashType::Data1, &argv, &[])
        .map_err(|_| Error::NoAuthCode)?;
    match syscalls::wait(pid) {
        Ok(0) => Ok(()),
        _ => Err(Error::BadSignature),
    }
}

/// Read the key fields and check that the key signed `text`. Returns the key's owner id.
///   alg 0, CKB secp256k1: key hash (20) | signature (65), over H("Nervos Message:" | text),
///     the way wallets sign a message; checked by ckb-auth algorithm 0.
///   alg 1, passkey (WebAuthn, P-256): key hash (20) | ad_len u16 | authenticator data |
///     cd_len u16 | client data JSON | public key (64) | signature r, s (64). The client data
///     must be a webauthn.get whose challenge is the text; the authenticator data must have
///     the user-present flag; the signature is over sha256(authenticator data |
///     sha256(client data)), checked by ckb-auth's P-256 verifier, algorithm 17, which also
///     ties the public key to the key hash.
fn signed_by(r: &mut R, alg: u8, pkh: &[u8], text: &[u8]) -> Result<[u8; 32], Error> {
    match alg {
        0 => {
            let sig = r.take(65)?;
            spawn_check(&AUTH, 0, sig, &h(&[b"Nervos Message:", text]), pkh)?;
        }
        1 => {
            let ad_len = r.u16()? as usize;
            let auth_data = r.take(ad_len)?;
            let cd_len = r.u16()? as usize;
            let client_data = r.take(cd_len)?;
            let key_and_sig = r.take(128)?;
            // user present (bit 0 of the flags, after the 32 byte rp id hash)
            if auth_data.len() < 37 || auth_data[32] & 1 == 0 {
                return Err(Error::BadPasskey);
            }
            // {"type":"webauthn.get","challenge":"<base64url of the text>"...
            let want = base64url(text);
            let n = CLIENT_DATA_HEAD.len();
            let ok = client_data.len() > n + want.len()
                && &client_data[..n] == CLIENT_DATA_HEAD
                && client_data[n..n + want.len()] == want[..]
                && client_data[n + want.len()] == b'"';
            if !ok {
                return Err(Error::BadPasskey);
            }
            let digest = sha256(&[auth_data, &sha256(&[client_data])]);
            spawn_check(&AUTH_R1, 17, key_and_sig, &digest, pkh)?;
        }
        _ => return Err(Error::BadAuth),
    }
    Ok(key_owner(alg, pkh))
}


/// Who owns a badge: the actor (0xff), or the key that signed the text of this action. The text
/// is built here because it holds `until`. Time cannot be proven not to have passed, so `until`
/// is held against the block of the shard's last update.
fn owner_of(r: &mut R, me: &[u8; 32], own_type: &[u8; 32], action: &[u8], b: &Badge, extra: &[(&[u8], Vec<u8>)]) -> Result<[u8; 32], Error> {
    let alg = r.u8()?;
    if alg == ACTOR {
        return Ok(*me);
    }
    if alg > 1 {
        return Err(Error::BadAuth);
    }
    let until = r.u64()?;
    let pkh = r.take(20)?;
    if until != 0 && header_seconds(0, Source::GroupInput)? >= until {
        return Err(Error::Expired);
    }
    signed_by(r, alg, pkh, &intent_text(action, own_type, b, until, extra))
}

/// (root, heat)
fn read_state(d: &[u8]) -> Result<([u8; 32], u8), Error> {
    if d.len() != DATA_LEN || d[0] != VERSION {
        return Err(Error::BadData);
    }
    let mut r = [0u8; 32];
    r.copy_from_slice(&d[1..33]);
    Ok((r, d[33]))
}

/// Blocks the shard input is proven to have rested: its relative block-number `since`.
fn rested_blocks() -> Result<u8, Error> {
    let since = ckb_std::high_level::load_input_since(0, Source::GroupInput)?;
    // top byte 0x80: relative, metric block number (RFC 0017)
    if since >> 56 != 0x80 {
        return Ok(0);
    }
    Ok((since & 0x00ff_ffff_ffff_ffff).min(255) as u8)
}

/// The heat after this update and the toll it owes.
fn heat_and_toll(old_heat: u8) -> Result<(u8, u64), Error> {
    let heat = old_heat.saturating_sub(rested_blocks()?.saturating_mul(COOL_PER_BLOCK)).saturating_add(1);
    if heat <= HEAT_FREE {
        return Ok((heat, 0));
    }
    let steps = heat - HEAT_FREE;
    if steps > TOLL_MAX_STEPS {
        return Err(Error::TooHot);
    }
    Ok((heat, TOLL_BASE << steps))
}

/// The one lock hash shared by every input outside this script group.
fn actor(own_type: &[u8; 32], guard: &[u8]) -> Result<[u8; 32], Error> {
    let mut who: Option<[u8; 32]> = None;
    let mut i = 0;
    loop {
        let lock = match load_cell_lock_hash(i, Source::Input) {
            Ok(l) => l,
            Err(SysError::IndexOutOfBound) => break,
            Err(e) => return Err(e.into()),
        };
        let is_shard = load_cell_type_hash(i, Source::Input)?.map(|t| &t == own_type).unwrap_or(false);
        if !is_shard {
            // a cell under the guard is a shard's, never a party
            if load_cell_lock(i, Source::Input)?.code_hash().as_slice() == guard {
                return Err(Error::NoActor);
            }
            match who {
                None => who = Some(lock),
                Some(w) if w == lock => {}
                Some(_) => return Err(Error::MixedActors),
            }
        }
        i += 1;
    }
    let w = who.ok_or(Error::NoActor)?;
    if w == ZERO {
        return Err(Error::NoActor);
    }
    Ok(w)
}

fn action_bytes() -> Result<Vec<u8>, Error> {
    let mut probe = [0u8; 0];
    let len = match syscalls::load_witness(&mut probe, 0, 0, Source::GroupInput) {
        Ok(n) | Err(SysError::LengthNotEnough(n)) => n,
        Err(_) => return Err(Error::NoWitness),
    };
    if len > MAX_WITNESS {
        return Err(Error::NoWitness);
    }
    let mut buf = vec![0u8; len];
    let got = syscalls::load_witness(&mut buf, 0, 0, Source::GroupInput).map_err(|_| Error::NoWitness)?;
    if got != len {
        return Err(Error::NoWitness);
    }
    let wa = WitnessArgsReader::from_slice(&buf).map_err(|_| Error::NoWitness)?;
    let b = wa.output_type().to_opt().ok_or(Error::NoWitness)?.raw_data();
    Ok(b.to_vec())
}

/// Check that `proof` shows `old` under `old_root` and `new` under `new_root`, same keys.
fn check(proof: &[u8], old_root: &[u8; 32], new_root: &[u8; 32], changes: &[([u8; 32], [u8; 32], [u8; 32])]) -> Result<(), Error> {
    for (i, a) in changes.iter().enumerate() {
        for b in &changes[i + 1..] {
            if a.0 == b.0 {
                return Err(Error::BadAction);
            }
        }
    }
    siblings_ok(proof, changes.len())?;
    let p = CompiledMerkleProof(proof.to_vec());
    let old: Vec<(H256, H256)> = changes.iter().map(|c| (c.0.into(), c.1.into())).collect();
    let new: Vec<(H256, H256)> = changes.iter().map(|c| (c.0.into(), c.2.into())).collect();
    match p.verify::<CkbBlake2b>(&(*old_root).into(), old) {
        Ok(true) => {}
        Ok(false) => return Err(Error::BadOldRoot),
        Err(_) => return Err(Error::BadProof),
    }
    match p.verify::<CkbBlake2b>(&(*new_root).into(), new) {
        Ok(true) => Ok(()),
        Ok(false) => Err(Error::BadNewRoot),
        Err(_) => Err(Error::BadProof),
    }
}

fn main() -> Result<(), Error> {
    let script = load_script()?;
    let args = script.args().raw_data();
    if args.len() != 64 {
        return Err(Error::BadArgs);
    }
    let guard = &args[32..64];
    // the reference this build accepts (data2 unless built upgradable for testnet)
    if script.hash_type().as_slice() != [HASH_TYPE] {
        return Err(Error::BadArgs);
    }
    ckb_std::type_id::check_type_id(0).map_err(|_| Error::TypeId)?;
    if present(1, Source::GroupInput) || present(1, Source::GroupOutput) {
        return Err(Error::Arity);
    }
    let has_in = present(0, Source::GroupInput);
    let has_out = present(0, Source::GroupOutput);
    if !has_out {
        return Err(if has_in { Error::NoDestroy } else { Error::Arity });
    }

    // the shard lock: the guard named in the args, same kind of reference, empty args
    let out_lock = load_cell_lock(0, Source::GroupOutput)?;
    let lock_ok = out_lock.code_hash().as_slice() == guard
        && out_lock.hash_type().as_slice() == [HASH_TYPE]
        && out_lock.args().raw_data().is_empty();
    if !lock_ok {
        return Err(Error::LockChanged);
    }
    let (new_root, new_heat) = read_state(&load_cell_data(0, Source::GroupOutput)?)?;

    if !has_in {
        return if new_root == ZERO && new_heat == 0 { Ok(()) } else { Err(Error::BadGenesis) };
    }

    // the input's lock was checked the same way when that cell was created
    let in_cap = load_cell_capacity(0, Source::GroupInput)?;
    let out_cap = load_cell_capacity(0, Source::GroupOutput)?;
    if out_cap < in_cap {
        return Err(Error::CapacityShrank);
    }
    let (old_root, old_heat) = read_state(&load_cell_data(0, Source::GroupInput)?)?;
    let own_type = load_script_hash()?;
    let me = actor(&own_type, guard)?;

    let bytes = action_bytes()?;
    let mut r = R { b: &bytes, p: 0 };
    let n = r.u16()? as usize;
    if n == 0 || n > MAX_ACTIONS {
        return Err(Error::BadCount);
    }
    // every key touched in this transaction: its value before, and its value so far
    let mut acc: Vec<([u8; 32], [u8; 32], [u8; 32])> = Vec::new();
    let mut last_pay: Option<usize> = None;
    for _ in 0..n {
        for (key, old, new) in one_action(&mut r, &me, &own_type, &mut last_pay)? {
            match acc.iter_mut().find(|e| e.0 == key) {
                Some(e) => {
                    if e.2 != old {
                        return Err(Error::BadSequence);
                    }
                    e.2 = new;
                }
                None => acc.push((key, old, new)),
            }
        }
    }
    check(r.rest(), &old_root, &new_root, &acc)?;

    let (heat, toll) = heat_and_toll(old_heat)?;
    if new_heat != heat {
        return Err(Error::BadHeat);
    }
    if out_cap < in_cap.checked_add(toll).ok_or(Error::TollNotPaid)? {
        return Err(Error::TollNotPaid);
    }
    Ok(())
}

type Change = ([u8; 32], [u8; 32], [u8; 32]);

/// Read one action and return the changes it makes: (key, value before, value after).
fn one_action(r: &mut R, me: &[u8; 32], own_type: &[u8; 32], last_pay: &mut Option<usize>) -> Result<Vec<Change>, Error> {
    let action = r.u8()?;
    match action {
        // create event
        1 => {
            let (salt, issuer) = (r.h32()?, r.h32()?);
            let max = r.u32()?;
            let terms = read_terms(r)?;
            let len = r.u32()? as usize;
            if len == 0 || len > MAX_EVENT_DATA {
                return Err(Error::BadEventData);
            }
            let meta = h(&[r.take(len).map_err(|_| Error::BadEventData)?]);
            if max == 0 {
                return Err(Error::BadMax);
            }
            let e = Event { organizer: *me, issuer, from: ZERO, max, issued: 0, meta, terms };
            Ok(vec![(event_key(&h(&[b"e", me, &salt])), ZERO, e.value())])
        }
        // issue
        2 => {
            let id = r.h32()?;
            let mut e = Event::read(r)?;
            if e.issuer == ZERO || e.issuer != *me {
                e.organized_by(me)?;
            }
            let n = r.u16()? as usize;
            if n == 0 || n > MAX_ISSUE {
                return Err(Error::BadCount);
            }
            let (first, before) = (e.issued, e.value());
            e.issued = first.checked_add(n as u32).ok_or(Error::CapExceeded)?;
            if e.issued > e.max {
                return Err(Error::CapExceeded);
            }
            let mut ch = Vec::with_capacity(n + 1);
            ch.push((event_key(&id), before, e.value()));
            for k in 0..n as u32 {
                let (to, content) = (r.h32()?, r.h32()?);
                if to == ZERO {
                    return Err(Error::ZeroOwner);
                }
                let number = first + 1 + k;
                check_content(r, &e, number, &content, true)?;
                ch.push((badge_key(&id, number), ZERO, badge_value(&to, &content, 0, &e.terms.rules, &ZERO)));
            }
            Ok(ch)
        }
        // transfer
        3 => {
            let b = Badge::read(r)?.free()?;
            let (old_listing, to) = (r.h32()?, r.h32()?);
            if to == ZERO {
                return Err(Error::ZeroOwner);
            }
            let owner = owner_of(r, me, own_type, b"transfer", &b, &[(b"to", h32_text(&to))])?;
            Ok(vec![b.moved(&owner, &old_listing, &to, &ZERO)?])
        }
        // list
        4 => {
            let b = Badge::read(r)?.free()?;
            let old_listing = r.h32()?;
            let sale = Sale::read(r)?;
            let mut lines: Vec<(&[u8], Vec<u8>)> = vec![(b"price", dec_text(sale.start))];
            if sale.falls() {
                lines.push((b"falls to", dec_text(sale.end)));
                lines.push((b"from time", dec_text(sale.t0 as u128)));
                lines.push((b"to time", dec_text(sale.t1 as u128)));
            }
            lines.push((b"currency", if sale.currency == ZERO { b"shannon (100000000 is 1 CKB)".to_vec() } else { h32_text(&sale.currency) }));
            lines.push((b"pay to", h32_text(&sale.pay_to)));
            if sale.only != ZERO {
                lines.push((b"only to", h32_text(&sale.only)));
            }
            if b.rules.royalty != 0 {
                let mut t = dec_text(b.rules.royalty as u128);
                t.extend_from_slice(b" of 10000");
                lines.push((b"royalty", t));
            }
            let owner = owner_of(r, me, own_type, b"list", &b, &lines)?;
            Ok(vec![b.moved(&owner, &old_listing, &owner, &sale.listing())?])
        }
        // unlist
        5 => {
            let b = Badge::read(r)?;
            let old_listing = r.h32()?;
            let owner = owner_of(r, me, own_type, b"unlist", &b, &[])?;
            Ok(vec![b.moved(&owner, &old_listing, &owner, &ZERO)?])
        }
        // fill
        6 => {
            let b = Badge::read(r)?.free()?;
            let seller = r.h32()?;
            let sale = Sale::read(r)?;
            let to = r.h32()?;
            let header = r.u32()? as usize;
            let pay_index = r.u32()? as usize;
            if seller == ZERO || to == ZERO {
                return Err(Error::ZeroOwner);
            }
            if sale.only != ZERO && sale.only != to {
                return Err(Error::OtherBuyer);
            }
            let price = if sale.falls() { sale.price_at(header_seconds(header, Source::HeaderDep)?) } else { sale.start };
            let mut ch = vec![b.moved(&seller, &sale.listing(), &to, &ZERO)?];
            if b.rules.royalty == 0 {
                pay(last_pay, pay_index, &sale.pay_to, &sale.currency, price)?;
                return Ok(ch);
            }
            // the organizer's part: who the organizer is comes from the event's entry
            let (e, read) = Event::of(r, &b)?;
            let royalty_index = r.u32()? as usize;
            let part = price * b.rules.royalty as u128 / 10_000;
            pay(last_pay, pay_index, &sale.pay_to, &sale.currency, price - part)?;
            if part > 0 {
                pay(last_pay, royalty_index, &e.organizer, &sale.currency, part)?;
            }
            ch.push(read);
            Ok(ch)
        }
        // burn
        7 => {
            let b = Badge::read(r)?;
            let old_listing = r.h32()?;
            let owner = owner_of(r, me, own_type, b"burn", &b, &[])?;
            Ok(vec![b.change(&owner, &old_listing, BURNED)])
        }
        // mint
        8 => {
            let id = r.h32()?;
            let mut e = Event::read(r)?;
            if !e.terms.open {
                return Err(Error::NotOpen);
            }
            let (to, content) = (r.h32()?, r.h32()?);
            if to == ZERO {
                return Err(Error::ZeroOwner);
            }
            let before = e.value();
            let number = e.issued.checked_add(1).ok_or(Error::CapExceeded)?;
            if number > e.max {
                return Err(Error::CapExceeded);
            }
            e.issued = number;
            check_content(r, &e, number, &content, false)?;
            let pay_index = r.u32()? as usize;
            if e.terms.price > 0 {
                pay(last_pay, pay_index, &e.organizer, &e.terms.currency, e.terms.price)?;
            }
            Ok(vec![
                (event_key(&id), before, e.value()),
                (badge_key(&id, number), ZERO, badge_value(&to, &content, 0, &e.terms.rules, &ZERO)),
            ])
        }
        // swap
        9 => {
            let a = Badge::read(r)?.free()?;
            let old_a = r.h32()?;
            let b = Badge::read(r)?.free()?;
            let old_b = r.h32()?;
            if a.id == b.id && a.number == b.number {
                return Err(Error::BadAction);
            }
            let other = |x: &Badge| -> [(&[u8], Vec<u8>); 3] {
                [(b"for number", dec_text(x.number as u128)), (b"for seq", dec_text(x.seq as u128)), (b"for event", h32_text(&x.id))]
            };
            let owner_a = owner_of(r, me, own_type, b"swap", &a, &other(&b))?;
            let owner_b = owner_of(r, me, own_type, b"swap", &b, &other(&a))?;
            Ok(vec![a.moved(&owner_a, &old_a, &owner_b, &ZERO)?, b.moved(&owner_b, &old_b, &owner_a, &ZERO)?])
        }
        // export a badge
        10 => {
            let b = Badge::read(r)?;
            let (old_listing, dest) = (r.h32()?, r.h32()?);
            if dest == ZERO || dest == *own_type {
                return Err(Error::BadDestination);
            }
            let owner = owner_of(r, me, own_type, b"export", &b, &[(b"to", h32_text(&dest))])?;
            let gone = exported_badge(&dest, &owner, &b.content, &b.rules);
            Ok(vec![b.change(&owner, &old_listing, gone)])
        }
        // export an event: the organizer stops issuing here
        11 => {
            let id = r.h32()?;
            let e = Event::read(r)?;
            e.organized_by(me)?;
            let dest = r.h32()?;
            if dest == ZERO || dest == *own_type {
                return Err(Error::BadDestination);
            }
            Ok(vec![(event_key(&id), e.value(), e.exported(&dest))])
        }
        // import an event the actor exported from another shard to this one
        12 => {
            let (old_id, source) = (r.h32()?, r.h32()?);
            let dep = r.u32()? as usize;
            let mut e = Event::read(r)?;
            e.organized_by(me)?;
            if e.max == 0 {
                return Err(Error::BadMax);
            }
            if e.issued > e.max {
                return Err(Error::CapExceeded);
            }
            let len = r.u32()? as usize;
            let proof = r.take(len)?;
            held_by(own_type, &source, dep, proof, event_key(&old_id), e.exported(own_type))?;
            e.from = source;
            Ok(vec![(event_key(&h(&[b"i", &source, &old_id])), ZERO, e.value())])
        }
        // import a badge of an imported event, for whoever owned it there
        13 => {
            let old_id = r.h32()?;
            let (e, _, v) = Event::wherever(r)?;
            let number = r.u32()?;
            let (owner, content) = (r.h32()?, r.h32()?);
            if number == 0 || number > e.issued {
                return Err(Error::CapExceeded);
            }
            if owner == ZERO {
                return Err(Error::ZeroOwner);
            }
            check_content(r, &e, number, &content, true)?;
            let dep = r.u32()? as usize;
            let len = r.u32()? as usize;
            let proof = r.take(len)?;
            if e.from == ZERO {
                return Err(Error::BadSource);
            }
            let id = h(&[b"i", &e.from, &old_id]);
            let gone = exported_badge(own_type, &owner, &content, &e.terms.rules);
            held_by(own_type, &e.from, dep, proof, badge_key(&old_id, number), gone)?;
            Ok(vec![(event_key(&id), v, v), (badge_key(&id, number), ZERO, badge_value(&owner, &content, 0, &e.terms.rules, &ZERO))])
        }
        // hand an event over: a new organizer, a new issuer, or both
        14 => {
            let id = r.h32()?;
            let (mut e, gone, before) = Event::wherever(r)?;
            e.organized_by(me)?;
            let (organizer, issuer) = (r.h32()?, r.h32()?);
            let index = r.u32()? as usize;
            if organizer == ZERO {
                return Err(Error::ZeroOwner);
            }
            if organizer == e.organizer && issuer == e.issuer {
                return Err(Error::BadAction);
            }
            if organizer != e.organizer {
                // a cell of the new organizer: a lock that exists and can be paid
                pay(last_pay, index, &organizer, &ZERO, 0)?;
            }
            e.organizer = organizer;
            e.issuer = issuer;
            Ok(vec![(event_key(&id), before, e.entry(&gone))])
        }
        // revoke: the organizer ends a badge made revocable
        15 => {
            let b = Badge::read(r)?;
            let (owner, old_listing) = (r.h32()?, r.h32()?);
            if owner == ZERO {
                return Err(Error::ZeroOwner);
            }
            if !b.rules.has(REVOCABLE) {
                return Err(Error::NoPower);
            }
            let (e, read) = Event::of(r, &b)?;
            e.organized_by(me)?;
            Ok(vec![b.change(&owner, &old_listing, REVOKED), read])
        }
        // amend: the organizer gives a recoverable badge another owner, a mutable one another content
        16 => {
            let b = Badge::read(r)?;
            let (owner, old_listing, to, content) = (r.h32()?, r.h32()?, r.h32()?, r.h32()?);
            if owner == ZERO || to == ZERO {
                return Err(Error::ZeroOwner);
            }
            let (moves, changes) = (to != owner, content != b.content);
            if !moves && !changes {
                return Err(Error::BadAction);
            }
            if (moves && !b.rules.has(RECOVERABLE)) || (changes && !b.rules.has(MUTABLE)) {
                return Err(Error::NoPower);
            }
            let (e, read) = Event::of(r, &b)?;
            e.organized_by(me)?;
            let after = badge_value(&to, &content, b.next()?, &b.rules, &ZERO);
            Ok(vec![b.change(&owner, &old_listing, after), read])
        }
        _ => Err(Error::BadAction),
    }
}
