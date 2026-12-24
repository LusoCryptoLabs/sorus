//! The guard: the lock script of a badge shard cell (SPEC.md, version 3).
//!
//! It runs when the shard cell is spent and checks, without relying on the type script, the
//! whole transition from the input shard cell to the output shard cell: the cell, the actor,
//! every action, the tree proof, signatures, payments, imports, heat and toll.
#![no_std]
#![no_main]

ckb_std::entry!(program_entry);
// Blocks are powers of two: 512 KiB for the longest witness, 256 KiB and 128 KiB for the entries of
// 32 issues of 32 badges, and room besides. The machine has 4 MiB.
ckb_std::default_alloc!(4096, 2097152, 64);
mod atomics;
mod smt;

use alloc::vec::Vec;
use blake2b_ref::Blake2bBuilder;
use ckb_std::ckb_constants::Source;
use ckb_std::ckb_types::core::ScriptHashType;
use ckb_std::ckb_types::packed::WitnessArgsReader;
use ckb_std::ckb_types::prelude::*;
use ckb_std::error::SysError;
use ckb_std::high_level::{
    load_cell_capacity, load_cell_lock, load_cell_lock_hash, load_cell_type, load_cell_type_hash,
    load_input_since, load_script, load_script_hash, load_witness, spawn_cell,
};
use ckb_std::syscalls;
use core::ffi::CStr;

// ---------- refusal codes ----------
// Section 14. Codes 50 to 57 are the guard's own.
const E_FORMAT: i8 = 15; // witness missing, not WitnessArgs, no output_type, or truncated fields
const E_VERSION: i8 = 14; // shard data is not 34 bytes with version 3
const E_ACTION: i8 = 16; // unknown action byte, a badge swapped with itself, or a change that changes nothing
const E_NO_ACTOR: i8 = 17;
const E_TWO_ACTORS: i8 = 18;
const E_LOCK: i8 = 19; // the output shard does not keep this lock
const E_CAPACITY: i8 = 20; // the output shard has less capacity than the input
const E_OLD_ROOT: i8 = 21; // the values claimed "before" do not give the input root
const E_NEW_ROOT: i8 = 22; // the values computed "after" do not give the output root
const E_MAX: i8 = 23;
const E_OVER_MAX: i8 = 24;
const E_COUNT: i8 = 25; // n out of 1..=32
const E_ZERO: i8 = 26; // a recipient, new owner or seller is zero
const E_PAYMENT: i8 = 27;
const E_DESTROYED: i8 = 28; // no output carries the shard's type
const E_DATA_LEN: i8 = 31;
const E_TERMS: i8 = 32;
const E_NOT_OPEN: i8 = 33;
const E_CONTENT: i8 = 34;
const E_ALG: i8 = 35;
const E_NO_AUTH: i8 = 36;
const E_SIGNATURE: i8 = 37;
const E_SEQUENCE: i8 = 38; // an action starts from another value than the one an earlier action left
const E_HEAT: i8 = 39;
const E_TOO_HOT: i8 = 40;
const E_TOLL: i8 = 41;
const E_DEST: i8 = 42; // an export destination is zero or this shard
const E_PASSKEY: i8 = 43; // passkey: authenticator data short or not user present, or client data not the assertion of this text
const E_EXPIRED: i8 = 44; // the signed text's time has passed
const E_BOUND: i8 = 45; // the badge is bound to its owner
const E_SALE: i8 = 46; // the sale is malformed
const E_BUYER: i8 = 47; // the listing is for another buyer
const E_HEADER: i8 = 48; // a header the action needs is not there
const E_OTHER_SHARD: i8 = 49; // the other shard is not there, or does not hold that value
const E_NO_TYPE: i8 = 50; // the cell under the guard has no type script
const E_GROUP: i8 = 51; // more than one input under this lock
const E_TYPE_SHAPE: i8 = 52; // type is not data2 with args type_id | this guard's code hash
const E_SELF_SHAPE: i8 = 53; // this lock is not data2 with empty args
const E_TWO_OUTPUTS: i8 = 54; // more than one output carries the shard's type
const E_ACTOR_IS_GUARD: i8 = 55; // the actor's lock runs the guard code
const E_SEQ_OVERFLOW: i8 = 56;
const E_SYSCALL: i8 = 57; // any other syscall failure
const E_ORGANIZER: i8 = 58; // the actor is not the organizer, nor, for an issue, the issuer
const E_POWER: i8 = 59; // the badge's rules do not give the organizer this power

/// Flags of the terms. The rules of a badge hold the same flags without OPEN.
const OPEN: u8 = 1;
const BOUND: u8 = 2;
const REVOCABLE: u8 = 4;
const RECOVERABLE: u8 = 8;
const MUTABLE: u8 = 16;
const ALL_FLAGS: u8 = 31;

/// ckb-auth, found among the cell deps by data hash (hash type data1).
const AUTH_CODE_HASH: [u8; 32] = [
    0x24, 0xcb, 0xc0, 0x57, 0x6a, 0xfd, 0x0b, 0xb1, 0xe7, 0x38, 0x71, 0x36, 0x3d, 0x47, 0x24, 0xd5,
    0xa0, 0x9f, 0x42, 0x8c, 0x16, 0x09, 0x0a, 0x0f, 0x2c, 0xb7, 0x1d, 0xe6, 0xa4, 0x22, 0x13, 0x72,
];
/// auth_libecc (P-256), found among the cell deps by data hash (hash type data1).
const AUTH_LIBECC_CODE_HASH: [u8; 32] = [
    0x6f, 0x38, 0x63, 0x54, 0x27, 0x99, 0xac, 0xc1, 0xaa, 0x85, 0x8f, 0x51, 0xce, 0xaa, 0x90, 0x19,
    0xe9, 0x16, 0xad, 0xc4, 0x92, 0x0f, 0x66, 0x58, 0xd0, 0x1f, 0xce, 0x29, 0xce, 0x85, 0x44, 0x54,
];
const ZERO: [u8; 32] = [0; 32];
const BURNED: [u8; 32] = [0xff; 32];
const REVOKED: [u8; 32] = [0xfe; 32];
const TERMS_LEN: usize = 83;
const SALE_LEN: usize = 144;
const MAX_ROYALTY: u16 = 5000;
/// Prices are below this, so that no product in this file passes 128 bits.
const PRICE_LIMIT: u128 = 1 << 96;
/// The largest witness read. One allocation of this size fits the heap; a larger witness is
/// refused by name instead of ending the script in the allocator.
const MAX_WITNESS: usize = 500_000;
/// How the shard's scripts must be referenced: data2 (4), fixed code. The `upgradable` build,
/// for testnet only, takes type (1): the code cell's type id, replaceable in place.
#[cfg(not(feature = "upgradable"))]
const DATA2: u8 = 4;
#[cfg(feature = "upgradable")]
const DATA2: u8 = 1;

type R<T> = Result<T, i8>;

fn sys(_: SysError) -> i8 {
    E_SYSCALL
}

pub fn program_entry() -> i8 {
    match run() {
        Ok(()) => 0,
        Err(e) => e,
    }
}

// ---------- hashing ----------

fn h(parts: &[&[u8]]) -> [u8; 32] {
    let mut b = Blake2bBuilder::new(32).personal(b"ckb-default-hash").build();
    for p in parts {
        b.update(p);
    }
    let mut o = [0u8; 32];
    b.finalize(&mut o);
    o
}

fn event_key(id: &[u8; 32]) -> [u8; 32] {
    h(&[&[1], id])
}
fn badge_key(id: &[u8; 32], n: u32) -> [u8; 32] {
    h(&[&[2], id, &n.to_le_bytes()])
}
/// The fields of an event, as section 2 hashes them.
#[derive(Clone, Copy)]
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
impl Event<'_> {
    fn value(&self) -> [u8; 32] {
        self.hash(&[], &[])
    }
    fn exported(&self, dest: &[u8; 32]) -> [u8; 32] {
        self.hash(b"X", dest)
    }
    /// What the entry holds: the live event when `gone` is zero, else the event exported there.
    fn entry(&self, gone: &[u8; 32]) -> [u8; 32] {
        if *gone == ZERO { self.value() } else { self.exported(gone) }
    }
    fn hash(&self, tag: &[u8], dest: &[u8]) -> [u8; 32] {
        h(&[
            tag,
            dest,
            &self.organizer,
            &self.issuer,
            &self.from,
            &self.max.to_le_bytes(),
            &self.issued.to_le_bytes(),
            &self.meta,
            self.terms.raw,
        ])
    }
}

/// flags u8 | royalty u16 | price u128 | currency(32) | dna_root(32), well formed.
#[derive(Clone, Copy)]
struct Terms<'a> {
    raw: &'a [u8],
    open: bool,
    price: u128,
    currency: [u8; 32],
    dna: [u8; 32],
    rules: [u8; 3],
}
fn terms(raw: &[u8]) -> R<Terms<'_>> {
    let mut c = Cur { b: raw, p: 0 };
    let flags = c.u8()?;
    let royalty = c.u16()?;
    let price = c.u128()?;
    let currency = c.h32()?;
    let dna = c.h32()?;
    let open = flags & OPEN != 0;
    if flags > ALL_FLAGS
        || royalty > MAX_ROYALTY
        || price >= PRICE_LIMIT
        || (!open && price != 0)
        || (price == 0 && currency != ZERO)
        || (flags & BOUND != 0 && royalty != 0)
        || (flags & MUTABLE != 0 && dna != ZERO)
    {
        return Err(E_TERMS);
    }
    let r = royalty.to_le_bytes();
    Ok(Terms { raw, open, price, currency, dna, rules: [flags & !OPEN, r[0], r[1]] })
}

/// pay_to(32) | only(32) | currency(32) | start u128 | end u128 | t0 u64 | t1 u64, well formed.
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
fn sale(raw: &[u8]) -> R<Sale<'_>> {
    let mut c = Cur { b: raw, p: 0 };
    let s = Sale {
        raw,
        pay_to: c.h32()?,
        only: c.h32()?,
        currency: c.h32()?,
        start: c.u128()?,
        end: c.u128()?,
        t0: c.u64()?,
        t1: c.u64()?,
    };
    let times_ok = if s.end == s.start {
        s.t0 == 0 && s.t1 == 0
    } else {
        s.t0 < s.t1 && s.t1 - s.t0 < 1 << 32
    };
    if s.pay_to == ZERO || s.end < 1 || s.end > s.start || s.start >= PRICE_LIMIT || !times_ok {
        return Err(E_SALE);
    }
    Ok(s)
}
impl Sale<'_> {
    fn falls(&self) -> bool {
        self.end < self.start
    }
    /// The price of a falling sale at `t`, Unix seconds. `sale` bounded the two factors to 96
    /// and 32 bits.
    fn price_at(&self, t: u64) -> u128 {
        if t <= self.t0 {
            self.start
        } else if t >= self.t1 {
            self.end
        } else {
            self.start - (self.start - self.end) * (t - self.t0) as u128 / (self.t1 - self.t0) as u128
        }
    }
    /// What the badge's value holds while it is for sale.
    fn listing(&self) -> [u8; 32] {
        h(&[self.raw])
    }
}

/// `listing` is zero, or the hash of the sale.
fn badge_value(owner: &[u8; 32], content: &[u8; 32], seq: u32, rules: &[u8; 3], listing: &[u8; 32]) -> [u8; 32] {
    h(&[owner, content, &seq.to_le_bytes(), rules, listing])
}
fn exported_badge(dest: &[u8; 32], owner: &[u8; 32], content: &[u8; 32], rules: &[u8; 3]) -> [u8; 32] {
    h(&[b"x", dest, owner, content, rules])
}
/// The id of an event that came from another shard.
fn imported_id(from: &[u8; 32], old_event_id: &[u8; 32]) -> [u8; 32] {
    h(&[b"i", from, old_event_id])
}

// ---------- reading the action bytes ----------

struct Cur<'a> {
    b: &'a [u8],
    p: usize,
}
impl<'a> Cur<'a> {
    fn take(&mut self, n: usize) -> R<&'a [u8]> {
        let end = self.p.checked_add(n).ok_or(E_FORMAT)?;
        if end > self.b.len() {
            return Err(E_FORMAT);
        }
        let s = &self.b[self.p..end];
        self.p = end;
        Ok(s)
    }
    fn u8(&mut self) -> R<u8> {
        Ok(self.take(1)?[0])
    }
    fn u16(&mut self) -> R<u16> {
        let s = self.take(2)?;
        Ok(u16::from_le_bytes([s[0], s[1]]))
    }
    fn u32(&mut self) -> R<u32> {
        let mut a = [0u8; 4];
        a.copy_from_slice(self.take(4)?);
        Ok(u32::from_le_bytes(a))
    }
    fn u64(&mut self) -> R<u64> {
        let mut a = [0u8; 8];
        a.copy_from_slice(self.take(8)?);
        Ok(u64::from_le_bytes(a))
    }
    fn h32(&mut self) -> R<[u8; 32]> {
        let mut a = [0u8; 32];
        a.copy_from_slice(self.take(32)?);
        Ok(a)
    }
    fn u128(&mut self) -> R<u128> {
        let mut a = [0u8; 16];
        a.copy_from_slice(self.take(16)?);
        Ok(u128::from_le_bytes(a))
    }
    /// The event fields of section 2, 219 bytes.
    fn event(&mut self) -> R<Event<'a>> {
        Ok(Event {
            organizer: self.h32()?,
            issuer: self.h32()?,
            from: self.h32()?,
            max: self.u32()?,
            issued: self.u32()?,
            meta: self.h32()?,
            terms: terms(self.take(TERMS_LEN)?)?,
        })
    }
    /// The event read of section 4: the event fields | gone(32).
    fn event_read(&mut self) -> R<(Event<'a>, [u8; 32])> {
        Ok((self.event()?, self.h32()?))
    }
    /// plen u8 | plen hashes
    fn hashes(&mut self) -> R<&'a [u8]> {
        let n = self.u8()? as usize;
        self.take(n * 32)
    }
    /// len u32 | len bytes
    fn blob(&mut self) -> R<&'a [u8]> {
        let n = self.u32()?;
        self.take(n as usize)
    }
    fn rest(&self) -> &'a [u8] {
        &self.b[self.p..]
    }
}

// ---------- state of one transaction ----------

struct Touch {
    key: [u8; 32],
    first: [u8; 32],
    now: [u8; 32],
}

struct Ctx {
    actor: [u8; 32],
    shard: [u8; 32],
    touched: Vec<Touch>,
    last_pay: Option<u32>,
}

impl Ctx {
    /// One tree entry goes from `before` to `after`. The first time a key is touched, `before`
    /// is what the proof must show against the input root; afterwards it must be the value the
    /// earlier action left.
    fn change(&mut self, key: [u8; 32], before: [u8; 32], after: [u8; 32]) -> R<()> {
        if let Some(t) = self.touched.iter_mut().find(|t| t.key == key) {
            if t.now != before {
                return Err(E_SEQUENCE);
            }
            t.now = after;
        } else {
            self.touched.push(Touch { key, first: before, now: after });
        }
        Ok(())
    }

    /// The actor is the organizer of `e`.
    fn is_organizer(&self, e: &Event) -> R<()> {
        if self.actor != e.organizer {
            return Err(E_ORGANIZER);
        }
        Ok(())
    }

    /// A payment: output `idx` has lock hash `to` and carries `amount`. In CKB: no type, no
    /// data, capacity >= `amount`. In a token: that type hash, and exactly 16 bytes of data
    /// holding at least `amount`. Payment indexes strictly increase through the transaction.
    fn pay(&mut self, idx: u32, to: &[u8; 32], currency: &[u8; 32], amount: u128) -> R<()> {
        if let Some(last) = self.last_pay {
            if idx <= last {
                return Err(E_PAYMENT);
            }
        }
        self.last_pay = Some(idx);
        let i = idx as usize;
        if load_cell_lock_hash(i, Source::Output).map_err(|_| E_PAYMENT)? != *to {
            return Err(E_PAYMENT);
        }
        let ty = load_cell_type_hash(i, Source::Output).map_err(|_| E_PAYMENT)?;
        // a read that does not fit the buffer is an error, so longer data is refused
        let paid = if *currency == ZERO {
            if ty.is_some() || syscalls::load_cell_data(&mut [], 0, i, Source::Output) != Ok(0) {
                return Err(E_PAYMENT);
            }
            load_cell_capacity(i, Source::Output).map_err(|_| E_PAYMENT)? as u128
        } else {
            let mut d = [0u8; 16];
            if ty != Some(*currency) || syscalls::load_cell_data(&mut d, 0, i, Source::Output) != Ok(16) {
                return Err(E_PAYMENT);
            }
            u128::from_le_bytes(d)
        };
        if paid < amount {
            return Err(E_PAYMENT);
        }
        Ok(())
    }

    /// The cell dep at `dep` is the shard `source`, and `proof` shows `value` at `key` in it.
    fn other_shard(&self, source: &[u8; 32], dep: u32, key: [u8; 32], value: [u8; 32], proof: &[u8]) -> R<()> {
        if *source == self.shard {
            return Err(E_OTHER_SHARD);
        }
        let i = dep as usize;
        if load_cell_type_hash(i, Source::CellDep).map_err(|_| E_OTHER_SHARD)? != Some(*source) {
            return Err(E_OTHER_SHARD);
        }
        // a shard under these same rules: its type names this type's code and this guard
        let theirs = load_cell_type(i, Source::CellDep).map_err(sys)?.ok_or(E_OTHER_SHARD)?;
        let ours = load_cell_type(0, Source::GroupInput).map_err(sys)?.ok_or(E_NO_TYPE)?;
        let (their_args, our_args) = (theirs.args().raw_data(), ours.args().raw_data());
        if theirs.code_hash().as_slice() != ours.code_hash().as_slice()
            || theirs.hash_type().as_slice() != ours.hash_type().as_slice()
            || their_args.len() != 64
            || their_args[32..64] != our_args[32..64]
        {
            return Err(E_OTHER_SHARD);
        }
        let (root, _) = shard_data(i, Source::CellDep).map_err(|_| E_OTHER_SHARD)?;
        match smt::roots(proof, &mut [(key, value, value)]) {
            Some((r, _)) if r == root => Ok(()),
            _ => Err(E_OTHER_SHARD),
        }
    }
}

/// The timestamp of a block header, in whole seconds. The header holds milliseconds, at bytes
/// 8 to 16 (after version u32 and compact_target u32) of its 208.
fn header_seconds(index: usize, source: Source) -> R<u64> {
    let mut d = [0u8; 208];
    if syscalls::load_header(&mut d, 0, index, source) != Ok(208) {
        return Err(E_HEADER);
    }
    let mut t = [0u8; 8];
    t.copy_from_slice(&d[8..16]);
    Ok(u64::from_le_bytes(t) / 1000)
}

// ---------- the signed text ----------

const HEX: &[u8; 16] = b"0123456789abcdef";

fn push_hex(t: &mut Vec<u8>, b: &[u8]) {
    for x in b {
        t.push(HEX[(x >> 4) as usize]);
        t.push(HEX[(x & 15) as usize]);
    }
}
/// A 32 byte value: 32 lowercase hex characters, a space, 32 more.
fn push_h32(t: &mut Vec<u8>, v: &[u8; 32]) {
    push_hex(t, &v[..16]);
    t.push(b' ');
    push_hex(t, &v[16..]);
}
fn push_dec(t: &mut Vec<u8>, mut v: u128) {
    let mut d = [0u8; 39];
    let mut i = d.len();
    loop {
        i -= 1;
        d[i] = b'0' + (v % 10) as u8;
        v /= 10;
        if v == 0 {
            break;
        }
    }
    t.extend_from_slice(&d[i..]);
}

fn push_line(t: &mut Vec<u8>, name: &str) {
    t.push(b'\n');
    t.extend_from_slice(name.as_bytes());
    t.extend_from_slice(b": ");
}
fn line_h32(t: &mut Vec<u8>, name: &str, v: &[u8; 32]) {
    push_line(t, name);
    push_h32(t, v);
}
fn line_dec(t: &mut Vec<u8>, name: &str, v: u128) {
    push_line(t, name);
    push_dec(t, v);
}

/// Reads the auth field of a badge's side and returns the owner it proves: the actor, or the
/// key owner `H("k" | alg | key_hash)` that signed the text of section 7. `lines` are the
/// action lines, each with a line feed before it.
fn auth_owner(c: &mut Cur, ctx: &Ctx, action: &str, b: &Head, lines: &[u8]) -> R<[u8; 32]> {
    let alg = c.u8()?;
    if alg == 0xff {
        return Ok(ctx.actor);
    }
    if alg > 1 {
        return Err(E_ALG);
    }
    let until = c.u64()?;
    let key_hash = c.take(20)?;
    // the block that holds the shard input must be from before `until`
    if until != 0 && header_seconds(0, Source::GroupInput)? >= until {
        return Err(E_EXPIRED);
    }

    let mut text = Vec::with_capacity(1024);
    text.extend_from_slice(b"CKB badge shard");
    push_line(&mut text, "action");
    text.extend_from_slice(action.as_bytes());
    line_dec(&mut text, "number", b.number as u128);
    line_dec(&mut text, "seq", b.seq as u128);
    text.extend_from_slice(lines);
    if until == 0 {
        push_line(&mut text, "send before");
        text.extend_from_slice(b"no limit");
    } else {
        line_dec(&mut text, "send before", until as u128);
    }
    line_h32(&mut text, "event", &b.event_id);
    line_h32(&mut text, "shard", &ctx.shard);

    if alg == 0 {
        // CKB secp256k1: signature(65) over H("Nervos Message:" | text)
        let sig = c.take(65)?;
        let digest = h(&[b"Nervos Message:", &text]);
        auth(&AUTH_CODE_HASH, 0, sig, &digest, key_hash)?;
    } else {
        // passkey: ad_len u16 | authenticator data | cd_len u16 | client data JSON |
        // public key(64) | signature(64)
        let ad_len = c.u16()? as usize;
        let ad = c.take(ad_len)?;
        let cd_len = c.u16()? as usize;
        let cd = c.take(cd_len)?;
        let pk_sig = c.take(128)?;
        // user present: bit 0 of byte 32
        if ad.len() < 37 || ad[32] & 1 == 0 {
            return Err(E_PASSKEY);
        }
        // {"type":"webauthn.get","challenge":"<base64url(text), no padding>"
        let mut want = Vec::with_capacity(40 + text.len() * 4 / 3 + 4);
        want.extend_from_slice(PASSKEY_PREFIX);
        push_b64url(&mut want, &text);
        want.push(b'"');
        if cd.len() < want.len() || cd[..want.len()] != want[..] {
            return Err(E_PASSKEY);
        }
        // the key hash is the first 20 bytes of H(x | y); ckb-auth checks it too
        if h(&[&pk_sig[..64]])[..20] != *key_hash {
            return Err(E_SIGNATURE);
        }
        let digest = sha256(&[ad, &sha256(&[cd])]);
        auth(&AUTH_LIBECC_CODE_HASH, 17, pk_sig, &digest, key_hash)?;
    }
    Ok(h(&[b"k", &[alg], key_hash]))
}

const PASSKEY_PREFIX: &[u8] = b"{\"type\":\"webauthn.get\",\"challenge\":\"";

fn sha256(parts: &[&[u8]]) -> [u8; 32] {
    use sha2::{Digest, Sha256};
    let mut s = Sha256::new();
    for p in parts {
        s.update(p);
    }
    s.finalize().into()
}

/// base64url (RFC 4648 section 5), no padding
fn push_b64url(t: &mut Vec<u8>, b: &[u8]) {
    const A: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
    for ch in b.chunks(3) {
        let n = (ch[0] as u32) << 16 | (*ch.get(1).unwrap_or(&0) as u32) << 8 | *ch.get(2).unwrap_or(&0) as u32;
        let out = ch.len() + 1; // 1 byte: 2 chars, 2 bytes: 3, 3 bytes: 4
        for i in 0..out {
            t.push(A[((n >> (18 - 6 * i)) & 63) as usize]);
        }
    }
}

/// Spawns a ckb-auth binary (by data hash) with the four hex arguments; exit 0 means valid.
fn auth(code_hash: &[u8; 32], alg: u8, sig: &[u8], digest: &[u8; 32], key_hash: &[u8]) -> R<()> {
    let arg = |b: &[u8]| {
        let mut v = Vec::with_capacity(b.len() * 2 + 1);
        push_hex(&mut v, b);
        v.push(0);
        v
    };
    let (a0, a1, a2, a3) = (arg(&[alg]), arg(sig), arg(digest), arg(key_hash));
    let argv = [cstr(&a0)?, cstr(&a1)?, cstr(&a2)?, cstr(&a3)?];
    let pid = spawn_cell(code_hash, ScriptHashType::Data1, &argv, &[]).map_err(|_| E_NO_AUTH)?;
    match syscalls::wait(pid) {
        Ok(0) => Ok(()),
        _ => Err(E_SIGNATURE),
    }
}

fn cstr(v: &[u8]) -> R<&CStr> {
    CStr::from_bytes_with_nul(v).map_err(|_| E_FORMAT)
}

// ---------- committed contents (section 6) ----------

/// `hashes` prove `content` for `number`, which is at least 1, in an event of `max`.
fn content_ok(hashes: &[u8], dna_root: &[u8; 32], max: u32, number: u32, content: &[u8; 32], any: bool) -> R<()> {
    if *dna_root == ZERO {
        if !hashes.is_empty() {
            return Err(E_CONTENT);
        }
        // issue and import: any content; mint: the content must be zero
        if !any && *content != ZERO {
            return Err(E_CONTENT);
        }
        return Ok(());
    }
    // the smallest d with 2^d >= max: every number has one place
    let depth = (0..=32).find(|d| 1u64 << d >= max as u64).ok_or(E_CONTENT)?;
    if hashes.len() != depth * 32 {
        return Err(E_CONTENT);
    }
    let mut cur = h(&[&[0], &number.to_le_bytes(), content]);
    let mut pos = number - 1;
    for s in hashes.chunks(32) {
        cur = if pos % 2 == 0 { h(&[&[1], &cur, s]) } else { h(&[&[1], s, &cur]) };
        pos /= 2;
    }
    if cur != *dna_root {
        return Err(E_CONTENT);
    }
    Ok(())
}

/// The head of a badge's action (section 4). Its rules are well formed.
struct Head {
    event_id: [u8; 32],
    number: u32,
    content: [u8; 32],
    seq: u32,
    rules: [u8; 3],
}
impl Head {
    fn read(c: &mut Cur) -> R<Head> {
        let mut b = Head { event_id: c.h32()?, number: c.u32()?, content: c.h32()?, seq: c.u32()?, rules: [0; 3] };
        b.rules.copy_from_slice(c.take(3)?);
        if b.rules[0] & !(ALL_FLAGS & !OPEN) != 0 || b.royalty() > MAX_ROYALTY || (b.has(BOUND) && b.royalty() != 0) {
            return Err(E_TERMS);
        }
        Ok(b)
    }
    fn royalty(&self) -> u16 {
        u16::from_le_bytes([self.rules[1], self.rules[2]])
    }
    fn has(&self, flag: u8) -> bool {
        self.rules[0] & flag != 0
    }
    fn not_bound(&self) -> R<()> {
        if self.has(BOUND) {
            return Err(E_BOUND);
        }
        Ok(())
    }
    /// The badge, now of `owner` and with `listing`, becomes `after`.
    fn change(&self, ctx: &mut Ctx, owner: &[u8; 32], listing: &[u8; 32], after: [u8; 32]) -> R<()> {
        let before = badge_value(owner, &self.content, self.seq, &self.rules, listing);
        ctx.change(badge_key(&self.event_id, self.number), before, after)
    }
    /// The value of this badge with `seq + 1`.
    fn next(&self, owner: &[u8; 32], content: &[u8; 32], listing: &[u8; 32]) -> R<[u8; 32]> {
        let seq = self.seq.checked_add(1).ok_or(E_SEQ_OVERFLOW)?;
        Ok(badge_value(owner, content, seq, &self.rules, listing))
    }
    /// The badge goes to `new_owner` (who may be the same), with `seq + 1` and no listing.
    fn pass(&self, ctx: &mut Ctx, owner: &[u8; 32], listing: &[u8; 32], new_owner: &[u8; 32]) -> R<()> {
        self.change(ctx, owner, listing, self.next(new_owner, &self.content, &ZERO)?)
    }
    /// An event read that stands for this badge: the rules agree and the entry stays as it is.
    fn event_read<'a>(&self, c: &mut Cur<'a>, ctx: &mut Ctx) -> R<Event<'a>> {
        let (e, gone) = c.event_read()?;
        if e.terms.rules != self.rules {
            return Err(E_TERMS);
        }
        let value = e.entry(&gone);
        ctx.change(event_key(&self.event_id), value, value)?;
        Ok(e)
    }
}

/// The action lines of a list text.
fn list_lines(s: &Sale, royalty: u16) -> Vec<u8> {
    let mut t = Vec::with_capacity(512);
    line_dec(&mut t, "price", s.start);
    if s.falls() {
        line_dec(&mut t, "falls to", s.end);
        line_dec(&mut t, "from time", s.t0 as u128);
        line_dec(&mut t, "to time", s.t1 as u128);
    }
    if s.currency == ZERO {
        push_line(&mut t, "currency");
        t.extend_from_slice(b"shannon (100000000 is 1 CKB)");
    } else {
        line_h32(&mut t, "currency", &s.currency);
    }
    line_h32(&mut t, "pay to", &s.pay_to);
    if s.only != ZERO {
        line_h32(&mut t, "only to", &s.only);
    }
    if royalty != 0 {
        line_dec(&mut t, "royalty", royalty as u128);
        t.extend_from_slice(b" of 10000");
    }
    t
}

/// The action lines of a swap text: the badge that comes in exchange.
fn swap_lines(other: &Head) -> Vec<u8> {
    let mut t = Vec::with_capacity(256);
    line_dec(&mut t, "for number", other.number as u128);
    line_dec(&mut t, "for seq", other.seq as u128);
    line_h32(&mut t, "for event", &other.event_id);
    t
}

fn to_line(to: &[u8; 32]) -> Vec<u8> {
    let mut t = Vec::with_capacity(128);
    line_h32(&mut t, "to", to);
    t
}

// ---------- the actions (section 5) ----------

fn action(c: &mut Cur, ctx: &mut Ctx) -> R<()> {
    let actor = ctx.actor;
    match c.u8()? {
        1 => {
            // create event
            let salt = c.h32()?;
            let issuer = c.h32()?;
            let max = c.u32()?;
            let raw_terms = c.take(TERMS_LEN)?;
            let len = c.u32()?;
            if max < 1 {
                return Err(E_MAX);
            }
            if !(1..=65536).contains(&len) {
                return Err(E_DATA_LEN);
            }
            let data = c.take(len as usize)?;
            let terms = terms(raw_terms)?;
            let e = Event { organizer: actor, issuer, from: ZERO, max, issued: 0, meta: h(&[data]), terms };
            let id = h(&[b"e", &actor, &salt]);
            ctx.change(event_key(&id), ZERO, e.value())
        }
        2 => {
            // issue
            let id = c.h32()?;
            let e = c.event()?;
            let n = c.u16()?;
            if actor != e.organizer && (e.issuer == ZERO || actor != e.issuer) {
                return Err(E_ORGANIZER);
            }
            if !(1..=32).contains(&n) {
                return Err(E_COUNT);
            }
            if e.issued as u64 + n as u64 > e.max as u64 {
                return Err(E_OVER_MAX);
            }
            let after = Event { issued: e.issued + n as u32, ..e };
            ctx.change(event_key(&id), e.value(), after.value())?;
            for k in 1..=n as u32 {
                let recipient = c.h32()?;
                let content = c.h32()?;
                if recipient == ZERO {
                    return Err(E_ZERO);
                }
                let number = e.issued + k;
                content_ok(c.hashes()?, &e.terms.dna, e.max, number, &content, true)?;
                ctx.change(badge_key(&id, number), ZERO, badge_value(&recipient, &content, 0, &e.terms.rules, &ZERO))?;
            }
            Ok(())
        }
        3 => {
            // transfer
            let b = Head::read(c)?;
            let old_listing = c.h32()?;
            let new_owner = c.h32()?;
            b.not_bound()?;
            if new_owner == ZERO {
                return Err(E_ZERO);
            }
            let owner = auth_owner(c, ctx, "transfer", &b, &to_line(&new_owner))?;
            b.pass(ctx, &owner, &old_listing, &new_owner)
        }
        4 => {
            // list
            let b = Head::read(c)?;
            let old_listing = c.h32()?;
            let raw_sale = c.take(SALE_LEN)?;
            b.not_bound()?;
            let s = sale(raw_sale)?;
            let owner = auth_owner(c, ctx, "list", &b, &list_lines(&s, b.royalty()))?;
            b.change(ctx, &owner, &old_listing, b.next(&owner, &b.content, &s.listing())?)
        }
        5 => {
            // unlist: also for a bound badge, and also with no listing
            let b = Head::read(c)?;
            let old_listing = c.h32()?;
            let owner = auth_owner(c, ctx, "unlist", &b, &[])?;
            b.pass(ctx, &owner, &old_listing, &owner)
        }
        6 => fill(c, ctx),
        7 => {
            // burn
            let b = Head::read(c)?;
            let old_listing = c.h32()?;
            let owner = auth_owner(c, ctx, "burn", &b, &[])?;
            b.change(ctx, &owner, &old_listing, BURNED)
        }
        8 => {
            // mint
            let id = c.h32()?;
            let e = c.event()?;
            let to = c.h32()?;
            let content = c.h32()?;
            if to == ZERO {
                return Err(E_ZERO);
            }
            if !e.terms.open {
                return Err(E_NOT_OPEN);
            }
            if e.issued >= e.max {
                return Err(E_OVER_MAX);
            }
            let number = e.issued + 1;
            content_ok(c.hashes()?, &e.terms.dna, e.max, number, &content, false)?;
            let pay_index = c.u32()?;
            if e.terms.price > 0 {
                ctx.pay(pay_index, &e.organizer, &e.terms.currency, e.terms.price)?;
            }
            let after = Event { issued: number, ..e };
            ctx.change(event_key(&id), e.value(), after.value())?;
            ctx.change(badge_key(&id, number), ZERO, badge_value(&to, &content, 0, &e.terms.rules, &ZERO))
        }
        9 => {
            // swap
            let a = Head::read(c)?;
            let old_a = c.h32()?;
            let b = Head::read(c)?;
            let old_b = c.h32()?;
            a.not_bound()?;
            b.not_bound()?;
            if a.event_id == b.event_id && a.number == b.number {
                return Err(E_ACTION);
            }
            let owner_a = auth_owner(c, ctx, "swap", &a, &swap_lines(&b))?;
            let owner_b = auth_owner(c, ctx, "swap", &b, &swap_lines(&a))?;
            a.pass(ctx, &owner_a, &old_a, &owner_b)?;
            b.pass(ctx, &owner_b, &old_b, &owner_a)
        }
        10 => {
            // export: also for a bound badge, whose owner stays the same
            let b = Head::read(c)?;
            let old_listing = c.h32()?;
            let dest = c.h32()?;
            if dest == ZERO || dest == ctx.shard {
                return Err(E_DEST);
            }
            let owner = auth_owner(c, ctx, "export", &b, &to_line(&dest))?;
            b.change(ctx, &owner, &old_listing, exported_badge(&dest, &owner, &b.content, &b.rules))
        }
        11 => {
            // export event
            let id = c.h32()?;
            let e = c.event()?;
            let dest = c.h32()?;
            ctx.is_organizer(&e)?;
            if dest == ZERO || dest == ctx.shard {
                return Err(E_DEST);
            }
            ctx.change(event_key(&id), e.value(), e.exported(&dest))
        }
        12 => {
            // import event
            let old_id = c.h32()?;
            let source = c.h32()?;
            let dep = c.u32()?;
            let old = c.event()?;
            let proof = c.blob()?;
            ctx.is_organizer(&old)?;
            if old.max < 1 {
                return Err(E_MAX);
            }
            if old.issued > old.max {
                return Err(E_OVER_MAX);
            }
            ctx.other_shard(&source, dep, event_key(&old_id), old.exported(&ctx.shard), proof)?;
            let e = Event { from: source, ..old };
            ctx.change(event_key(&imported_id(&source, &old_id)), ZERO, e.value())
        }
        13 => {
            // import badge: anyone may send it
            let old_id = c.h32()?;
            let (e, gone) = c.event_read()?;
            let number = c.u32()?;
            let owner = c.h32()?;
            let content = c.h32()?;
            let hashes = c.hashes()?;
            let dep = c.u32()?;
            let proof = c.blob()?;
            if owner == ZERO {
                return Err(E_ZERO);
            }
            if number < 1 || number > e.issued {
                return Err(E_OVER_MAX);
            }
            content_ok(hashes, &e.terms.dna, e.max, number, &content, true)?;
            if e.from == ZERO {
                return Err(E_OTHER_SHARD);
            }
            let value = exported_badge(&ctx.shard, &owner, &content, &e.terms.rules);
            ctx.other_shard(&e.from, dep, badge_key(&old_id, number), value, proof)?;
            let id = imported_id(&e.from, &old_id);
            // the event is only read
            let event_now = e.entry(&gone);
            ctx.change(event_key(&id), event_now, event_now)?;
            ctx.change(badge_key(&id, number), ZERO, badge_value(&owner, &content, 0, &e.terms.rules, &ZERO))
        }
        14 => {
            // hand over: also an event that left, which stays exported to the same place
            let id = c.h32()?;
            let (e, gone) = c.event_read()?;
            let organizer = c.h32()?;
            let issuer = c.h32()?;
            let index = c.u32()?;
            ctx.is_organizer(&e)?;
            if organizer == ZERO {
                return Err(E_ZERO);
            }
            if organizer == e.organizer && issuer == e.issuer {
                return Err(E_ACTION);
            }
            if organizer != e.organizer {
                // an output that shows the new lock exists
                ctx.pay(index, &organizer, &ZERO, 0)?;
            }
            let after = Event { organizer, issuer, ..e };
            ctx.change(event_key(&id), e.entry(&gone), after.entry(&gone))
        }
        15 => {
            // revoke: also a bound badge
            let b = Head::read(c)?;
            let owner = c.h32()?;
            let old_listing = c.h32()?;
            let e = b.event_read(c, ctx)?;
            ctx.is_organizer(&e)?;
            if owner == ZERO {
                return Err(E_ZERO);
            }
            if !b.has(REVOCABLE) {
                return Err(E_POWER);
            }
            b.change(ctx, &owner, &old_listing, REVOKED)
        }
        16 => {
            // amend: also a bound badge
            let b = Head::read(c)?;
            let owner = c.h32()?;
            let old_listing = c.h32()?;
            let new_owner = c.h32()?;
            let new_content = c.h32()?;
            let e = b.event_read(c, ctx)?;
            ctx.is_organizer(&e)?;
            if owner == ZERO || new_owner == ZERO {
                return Err(E_ZERO);
            }
            let (moved, edited) = (new_owner != owner, new_content != b.content);
            if !moved && !edited {
                return Err(E_ACTION);
            }
            if (moved && !b.has(RECOVERABLE)) || (edited && !b.has(MUTABLE)) {
                return Err(E_POWER);
            }
            b.change(ctx, &owner, &old_listing, b.next(&new_owner, &new_content, &ZERO)?)
        }
        _ => Err(E_ACTION),
    }
}

/// Action 6: the actor pays for a listed badge, which goes to `to`.
fn fill(c: &mut Cur, ctx: &mut Ctx) -> R<()> {
    let b = Head::read(c)?;
    let seller = c.h32()?;
    let raw_sale = c.take(SALE_LEN)?;
    let to = c.h32()?;
    let header = c.u32()?;
    let pay_index = c.u32()?;
    let royalty = if b.royalty() > 0 { Some((b.event_read(c, ctx)?, c.u32()?)) } else { None };
    b.not_bound()?;
    if seller == ZERO || to == ZERO {
        return Err(E_ZERO);
    }
    let s = sale(raw_sale)?;
    if s.only != ZERO && s.only != to {
        return Err(E_BUYER);
    }
    let p = if s.falls() { s.price_at(header_seconds(header as usize, Source::HeaderDep)?) } else { s.start };
    match royalty {
        None => ctx.pay(pay_index, &s.pay_to, &s.currency, p)?,
        Some((e, royalty_index)) => {
            // p is below 2^96 and the royalty at most half
            let r = p * b.royalty() as u128 / 10000;
            ctx.pay(pay_index, &s.pay_to, &s.currency, p - r)?;
            if r > 0 {
                ctx.pay(royalty_index, &e.organizer, &s.currency, r)?;
            }
        }
    }
    b.pass(ctx, &seller, &s.listing(), &to)
}

// ---------- the cell (section 1), the actor (section 3), heat (section 9) ----------

/// version(1) = 3 | root(32) | heat(1). Data of another length does not give Ok(34).
fn shard_data(index: usize, source: Source) -> R<([u8; 32], u8)> {
    let mut d = [0u8; 34];
    if syscalls::load_cell_data(&mut d, 0, index, source) != Ok(34) || d[0] != 3 {
        return Err(E_VERSION);
    }
    let mut root = [0u8; 32];
    root.copy_from_slice(&d[1..33]);
    Ok((root, d[33]))
}

fn run() -> R<()> {
    let me = load_script().map_err(sys)?;
    let me_hash = load_script_hash().map_err(sys)?;
    let my_code: [u8; 32] = me.code_hash().unpack();
    if me.hash_type().as_slice()[0] != DATA2 || !me.args().raw_data().is_empty() {
        return Err(E_SELF_SHAPE);
    }

    // The actor: every input that is not under this lock has one same lock, not the guard's.
    let mut actor: Option<[u8; 32]> = None;
    let mut i = 0;
    loop {
        let lh = match load_cell_lock_hash(i, Source::Input) {
            Ok(x) => x,
            Err(SysError::IndexOutOfBound) => break,
            Err(e) => return Err(sys(e)),
        };
        if lh != me_hash {
            let lock = load_cell_lock(i, Source::Input).map_err(sys)?;
            let code: [u8; 32] = lock.code_hash().unpack();
            if code == my_code {
                return Err(E_ACTOR_IS_GUARD);
            }
            match actor {
                None => actor = Some(lh),
                Some(a) if a != lh => return Err(E_TWO_ACTORS),
                _ => {}
            }
        }
        i += 1;
    }
    let actor = actor.ok_or(E_NO_ACTOR)?;

    // Exactly one input under this lock.
    match load_cell_capacity(1, Source::GroupInput) {
        Err(SysError::IndexOutOfBound) => {}
        Ok(_) => return Err(E_GROUP),
        Err(e) => return Err(sys(e)),
    }

    // The input shard: it has a type, data2, args type_id | this guard's code hash.
    let ty = load_cell_type(0, Source::GroupInput).map_err(sys)?.ok_or(E_NO_TYPE)?;
    let args = ty.args().raw_data();
    if ty.hash_type().as_slice()[0] != DATA2 || args.len() != 64 || args[32..64] != my_code {
        return Err(E_TYPE_SHAPE);
    }
    let shard = load_cell_type_hash(0, Source::GroupInput).map_err(sys)?.ok_or(E_NO_TYPE)?;
    let in_cap = load_cell_capacity(0, Source::GroupInput).map_err(sys)?;
    let (old_root, heat_in) = shard_data(0, Source::GroupInput)?;

    // The output shard: the one output with the same type; it keeps this lock.
    let mut out: Option<usize> = None;
    let mut j = 0;
    loop {
        match load_cell_type_hash(j, Source::Output) {
            Ok(Some(t)) if t == shard => {
                if out.is_some() {
                    return Err(E_TWO_OUTPUTS);
                }
                out = Some(j);
            }
            Ok(_) => {}
            Err(SysError::IndexOutOfBound) => break,
            Err(e) => return Err(sys(e)),
        }
        j += 1;
    }
    let out = out.ok_or(E_DESTROYED)?;
    if load_cell_lock_hash(out, Source::Output).map_err(sys)? != me_hash {
        return Err(E_LOCK);
    }
    let out_cap = load_cell_capacity(out, Source::Output).map_err(sys)?;
    if out_cap < in_cap {
        return Err(E_CAPACITY);
    }
    let (new_root, heat_out) = shard_data(out, Source::Output)?;

    // The witness: n u16 | action 1 | ... | action n | proof
    // It is loaded once and read where it lies.
    match syscalls::load_witness(&mut [], 0, 0, Source::GroupInput) {
        Err(SysError::LengthNotEnough(n)) if n <= MAX_WITNESS => {}
        _ => return Err(E_FORMAT),
    }
    let witness = load_witness(0, Source::GroupInput).map_err(|_| E_FORMAT)?;
    let wa = WitnessArgsReader::from_slice(&witness).map_err(|_| E_FORMAT)?;
    let body = wa.output_type().to_opt().ok_or(E_FORMAT)?.raw_data();
    let mut c = Cur { b: body, p: 0 };
    let n = c.u16()?;
    if !(1..=32).contains(&n) {
        return Err(E_COUNT);
    }
    let mut ctx = Ctx { actor, shard, touched: Vec::new(), last_pay: None };
    for _ in 0..n {
        action(&mut c, &mut ctx)?;
    }

    // One proof for every key touched: with the values before it must give the input root,
    // with the values after the output root. Nothing follows the proof.
    let mut leaves: Vec<([u8; 32], [u8; 32], [u8; 32])> = ctx.touched.iter().map(|t| (t.key, t.first, t.now)).collect();
    let (root_before, root_after) = smt::roots(c.rest(), &mut leaves).ok_or(E_OLD_ROOT)?;
    if root_before != old_root {
        return Err(E_OLD_ROOT);
    }
    if root_after != new_root {
        return Err(E_NEW_ROOT);
    }

    // Heat and toll.
    let since = load_input_since(0, Source::GroupInput).map_err(sys)?;
    let rested: u32 = if since >> 56 == 0x80 { (since & 0x00ff_ffff_ffff_ffff).min(255) as u32 } else { 0 };
    let cooled = (heat_in as u32).saturating_sub(2 * rested);
    let heat = (cooled + 1).min(255);
    if heat_out as u32 != heat {
        return Err(E_HEAT);
    }
    if heat > 16 {
        let steps = heat - 16;
        if steps > 40 {
            return Err(E_TOO_HOT);
        }
        let need = in_cap.checked_add(100_000u64 << steps).ok_or(E_TOLL)?;
        if out_cap < need {
            return Err(E_TOLL);
        }
    }
    Ok(())
}
