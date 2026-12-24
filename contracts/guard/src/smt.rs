//! Both roots of one `CompiledMerkleProof` in a single pass.
//!
//! This follows `CompiledMerkleProof::compute_root` of nervosnetwork/sparse-merkle-tree at
//! commit e755dd1 (version 0.6.2) step by step: same opcodes, same hashes. Opcode Q
//! also checks what SPEC.md section 3 asks of a sibling (see `fits`). Two other things differ,
//! neither in the result:
//! - each stack item carries two values, the one before and the one after, so the opcode
//!   stream (which does not depend on the values) is read once for both roots;
//! - opcode O (merge with n zero siblings) does not rebuild the node key and the merge value at
//!   every height. In the library that loop is about nine tenths of the cost of a proof.
//!
use alloc::vec::Vec;
use blake2b_ref::Blake2bBuilder;

const ZERO: [u8; 32] = [0; 32];

fn hash(parts: &[&[u8]]) -> [u8; 32] {
    let mut b = Blake2bBuilder::new(32).personal(b"ckb-default-hash").build();
    for p in parts {
        b.update(p);
    }
    let mut o = [0u8; 32];
    b.finalize(&mut o);
    o
}

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
enum Mv {
    Value([u8; 32]),
    Zeros { base: [u8; 32], bits: [u8; 32], count: u8 },
}

impl Mv {
    fn is_zero(&self) -> bool {
        matches!(self, Mv::Value(v) if *v == ZERO)
    }
    /// MergeValue::hash
    fn hash(&self) -> [u8; 32] {
        match self {
            Mv::Value(v) => *v,
            Mv::Zeros { base, bits, count } => hash(&[&[2], base, bits, &[*count]]),
        }
    }
}

fn get_bit(k: &[u8; 32], i: u8) -> bool {
    (k[(i / 8) as usize] >> (i % 8)) & 1 != 0
}
fn set_bit(k: &mut [u8; 32], i: u8) {
    k[(i / 8) as usize] |= 1 << (i % 8);
}
/// H256::parent_path
fn parent_path(k: &[u8; 32], height: u8) -> [u8; 32] {
    if height == u8::MAX {
        return ZERO;
    }
    let start = height + 1;
    let mut t = ZERO;
    let sb = (start / 8) as usize;
    t[sb..].copy_from_slice(&k[sb..]);
    let r = start % 8;
    if r > 0 {
        t[sb] &= 0xffu8 << r;
    }
    t
}

/// merge_with_zero
fn merge_with_zero(height: u8, node_key: &[u8; 32], v: &Mv, set: bool) -> Mv {
    match v {
        Mv::Value(x) => {
            let mut bits = ZERO;
            if set {
                set_bit(&mut bits, height);
            }
            Mv::Zeros { base: hash(&[&[height], node_key, x]), bits, count: 1 }
        }
        Mv::Zeros { base, bits, count } => {
            let mut b = *bits;
            if set {
                set_bit(&mut b, height);
            }
            Mv::Zeros { base: *base, bits: b, count: count.wrapping_add(1) }
        }
    }
}

/// merge
fn merge(height: u8, node_key: &[u8; 32], l: &Mv, r: &Mv) -> Mv {
    if l.is_zero() && r.is_zero() {
        return Mv::Value(ZERO);
    }
    if l.is_zero() {
        return merge_with_zero(height, node_key, r, true);
    }
    if r.is_zero() {
        return merge_with_zero(height, node_key, l, false);
    }
    Mv::Value(hash(&[&[1], &[height], node_key, &l.hash(), &r.hash()]))
}

/// One node merged with its sibling: the order follows the key's bit at `height`.
fn with_sibling(height: u8, key: &[u8; 32], node_key: &[u8; 32], v: &Mv, sib: &Mv) -> Mv {
    if get_bit(key, height) {
        merge(height, node_key, sib, v)
    } else {
        merge(height, node_key, v, sib)
    }
}

/// The O loop: `v` merged with a zero sibling at every height from `from` to `to`. Each step is
/// `merge` with one side zero; only the first step on a non-zero value hashes.
fn with_zeros(key: &[u8; 32], from: u8, to: u8, mut v: Mv) -> Mv {
    let mut height = from;
    loop {
        let set = get_bit(key, height);
        match &mut v {
            Mv::Value(x) if *x == ZERO => {}
            Mv::Value(_) => v = merge_with_zero(height, &parent_path(key, height), &v, set),
            Mv::Zeros { bits, count, .. } => {
                if set {
                    set_bit(bits, height);
                }
                *count = count.wrapping_add(1);
            }
        }
        if height == to {
            return v;
        }
        height += 1;
    }
}

/// A sibling at `height` made of `count` merges with empty neighbours: they lie in the heights
/// `height - count .. height`, and only those can have a bit (section 3).
fn fits(height: u8, bits: &[u8; 32], count: u8) -> bool {
    count >= 1 && count <= height && (0..=255u8).all(|i| !get_bit(bits, i) || (i < height && i >= height - count))
}

struct Item {
    height: u16,
    key: [u8; 32],
    a: Mv,
    b: Mv,
}

/// The roots given by `proof` for the values `(key, a, b)`: first with every `a`, then with
/// every `b`. None where the proof does not parse or a sibling does not fit. Keys must be distinct, as in the
/// library (a repeated key cannot pass opcode H).
pub fn roots(proof: &[u8], leaves: &mut [([u8; 32], [u8; 32], [u8; 32])]) -> Option<([u8; 32], [u8; 32])> {
    // H256's order compares from the last byte to the first
    leaves.sort_unstable_by(|x, y| x.0.iter().rev().cmp(y.0.iter().rev()));
    let mut pc = 0usize;
    let mut leaf = 0usize;
    let mut stack: Vec<Item> = Vec::new();
    while pc < proof.len() {
        let code = proof[pc];
        pc += 1;
        match code {
            0x4C => {
                // L
                let (k, a, b) = *leaves.get(leaf)?;
                stack.push(Item { height: 0, key: k, a: Mv::Value(a), b: Mv::Value(b) });
                leaf += 1;
            }
            0x50 | 0x51 => {
                // P, Q
                if stack.is_empty() {
                    return None;
                }
                let sib = if code == 0x50 {
                    if pc + 32 > proof.len() {
                        return None;
                    }
                    let mut d = [0u8; 32];
                    d.copy_from_slice(&proof[pc..pc + 32]);
                    pc += 32;
                    Mv::Value(d)
                } else {
                    if pc + 65 > proof.len() {
                        return None;
                    }
                    let count = proof[pc];
                    let mut base = [0u8; 32];
                    base.copy_from_slice(&proof[pc + 1..pc + 33]);
                    let mut bits = [0u8; 32];
                    bits.copy_from_slice(&proof[pc + 33..pc + 65]);
                    pc += 65;
                    Mv::Zeros { base, bits, count }
                };
                let it = stack.pop().unwrap();
                if it.height > 255 {
                    return None;
                }
                let height = it.height as u8;
                if let Mv::Zeros { bits, count, .. } = &sib {
                    if !fits(height, bits, *count) {
                        return None;
                    }
                }
                let pk = parent_path(&it.key, height);
                let a = with_sibling(height, &it.key, &pk, &it.a, &sib);
                let b = with_sibling(height, &it.key, &pk, &it.b, &sib);
                stack.push(Item { height: it.height + 1, key: pk, a, b });
            }
            0x48 => {
                // H
                if stack.len() < 2 {
                    return None;
                }
                let y = stack.pop().unwrap();
                let x = stack.pop().unwrap();
                if x.height != y.height || x.height > 255 {
                    return None;
                }
                let height = x.height as u8;
                let pk = parent_path(&x.key, height);
                if pk != parent_path(&y.key, height) || get_bit(&x.key, height) == get_bit(&y.key, height) {
                    return None;
                }
                let (a, b) = if get_bit(&x.key, height) {
                    (merge(height, &pk, &y.a, &x.a), merge(height, &pk, &y.b, &x.b))
                } else {
                    (merge(height, &pk, &x.a, &y.a), merge(height, &pk, &x.b, &y.b))
                };
                stack.push(Item { height: x.height + 1, key: pk, a, b });
            }
            0x4F => {
                // O
                if stack.is_empty() || pc >= proof.len() {
                    return None;
                }
                let n = proof[pc];
                pc += 1;
                let zeros: u16 = if n == 0 { 256 } else { n as u16 };
                let it = stack.pop().unwrap();
                // the library fails inside its loop as soon as a height passes 255
                if it.height > 255 || it.height + zeros - 1 > 255 {
                    return None;
                }
                let from = it.height as u8;
                let to = (it.height + zeros - 1) as u8;
                let a = with_zeros(&it.key, from, to, it.a);
                let b = with_zeros(&it.key, from, to, it.b);
                stack.push(Item { height: to as u16 + 1, key: parent_path(&it.key, to), a, b });
            }
            _ => return None,
        }
    }
    if stack.len() != 1 || stack[0].height != 256 || leaf != leaves.len() {
        return None;
    }
    Some((stack[0].a.hash(), stack[0].b.hash()))
}
