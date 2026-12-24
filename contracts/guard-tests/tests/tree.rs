//! The guard's proof reader against the library, on random trees and random updates.
extern crate alloc;
#[path = "../../guard/src/smt.rs"]
mod smt;
mod world;
use sparse_merkle_tree::CompiledMerkleProof;
use world::*;

#[test]
fn both_roots_are_the_librarys() {
    let mut shapes = 0;
    for seed in 0u32..600 {
        let r = |tag: &[u8], i: u32| h(&[tag, &seed.to_le_bytes(), &i.to_le_bytes()]);
        // half of the keys lie close together, so that forks happen at every height
        let key = |i: u32| {
            let mut k = r(b"key", i);
            if i % 2 == 1 {
                let low = k[0] as usize % 32;
                let near = r(b"key", i / 8 * 8);
                k[low..].copy_from_slice(&near[low..]);
            }
            k
        };
        let mut t = Tree::default();
        let n = [0, 1, 2, 5, 40, 300][seed as usize % 6];
        for i in 0..n {
            t.update(key(i).into(), r(b"v", i).into()).unwrap();
        }
        let mut keys: Vec<W32> = (0..1 + seed % 9).map(|i| key(i * 7 % (n + 8))).collect();
        keys.sort();
        keys.dedup();
        let p = proof_of(&t, &keys);
        let before = w32(t.root());
        let mut leaves = vec![];
        for (i, k) in keys.iter().enumerate() {
            let old = w32(&t.get(&(*k).into()).unwrap());
            // a new value, an emptied entry, or one only read
            let new = match r(b"what", i as u32)[0] % 3 { 0 => r(b"new", i as u32), 1 => ZERO, _ => old };
            leaves.push((*k, old, new));
        }
        for (k, _, new) in &leaves {
            t.update((*k).into(), (*new).into()).unwrap();
        }
        assert_eq!(smt::roots(&p, &mut leaves), Some((before, w32(t.root()))), "seed {seed}");
        shapes += p.contains(&0x51) as u32;
    }
    assert!(shapes > 100);
}

/// Whether every sibling of a run fits its height (SPEC.md section 3), read apart from the guard.
fn fits(p: &[u8]) -> bool {
    let (mut hs, mut i): (Vec<usize>, usize) = (vec![], 0);
    while i < p.len() {
        match p[i] {
            0x4c => hs.push(0),
            0x48 => {
                hs.pop();
                *hs.last_mut().unwrap() += 1;
            }
            0x4f => *hs.last_mut().unwrap() += if p[i + 1] == 0 { 256 } else { p[i + 1] as usize },
            _ => {
                let at = *hs.last().unwrap();
                if p[i] == 0x51 {
                    let n = p[i + 1] as usize;
                    let bits = &p[i + 34..i + 66];
                    if n == 0 || n > at || (0..256).any(|b| bits[b / 8] >> (b % 8) & 1 == 1 && !(at - n..at).contains(&b)) {
                        return false;
                    }
                }
                *hs.last_mut().unwrap() += 1;
            }
        }
        i += match p[i] { 0x50 => 33, 0x51 => 66, 0x4f => 2, _ => 1 };
    }
    true
}

/// A proof is taken where the library takes it and its siblings fit, with the same roots, and nowhere else.
#[test]
fn a_broken_proof_is_read_as_the_library_reads_it() {
    let (mut taken, mut unfit, mut refused) = (0, 0, 0);
    let mut state = 0x9e37_79b9_7f4a_7c15u64;
    let mut n = move |max: usize| {
        state ^= state << 13;
        state ^= state >> 7;
        state ^= state << 17;
        (state >> 11) as usize % max
    };
    for seed in 0u32..3000 {
        let mut t = Tree::default();
        // keys that fork low, high, and in between
        let key = |i: usize| {
            let mut k = h(&[b"k", &(seed / 4).to_le_bytes()]);
            for (b, at) in [0usize, 1, 7, 8, 128, 254, 255].iter().enumerate() {
                k[at / 8] ^= ((i >> b & 1) as u8) << (at % 8);
            }
            k
        };
        let count = n(12);
        for _ in 0..count {
            t.update(key(n(128)).into(), h(&[&n(1 << 30).to_le_bytes()]).into()).unwrap();
        }
        let mut keys: Vec<W32> = (0..1 + n(4)).map(|_| key(n(128))).collect();
        keys.sort_by(|a, b| a.iter().rev().cmp(b.iter().rev()));
        keys.dedup();
        let p = proof_of(&t, &keys);
        let mut steps: Vec<Vec<u8>> = vec![];
        let mut i = 0;
        while i < p.len() {
            let len = match p[i] { 0x50 => 33, 0x51 => 66, 0x4f => 2, _ => 1 };
            steps.push(p[i..i + len].to_vec());
            i += len;
        }
        for _ in 0..12 {
            let mut s = steps.clone();
            let mut ks = keys.clone();
            for _ in 0..1 + n(2) {
                let i = n(s.len().max(1)).min(s.len().saturating_sub(1));
                if s.is_empty() {
                    break;
                }
                match n(10) {
                    0 => drop(s.remove(i)),
                    1 => { let x = s[i].clone(); s.insert(i, x) }
                    2 => { let j = n(s.len()); s.swap(i, j) }
                    3 => s.insert(i, vec![[0x4c, 0x48][n(2)]]),
                    4 => s.push(vec![0x4f, n(3) as u8]),
                    5 => if s[i].len() > 1 { let b = 1 + n(s[i].len() - 1); s[i][b] ^= 1 << n(8) },
                    6 => if s[i].len() == 2 { let m = s[i][1]; s.splice(i..=i, [vec![0x4f, 1], vec![0x4f, m.wrapping_sub(1)]]); },
                    7 => { ks.remove(n(ks.len())); if ks.is_empty() { ks.push(key(n(128))) } }
                    8 => { let k = key(n(128)); if !ks.contains(&k) { ks.push(k) } }
                    _ => { let k = n(ks.len()); let new = key(n(128)); if !ks.contains(&new) { ks[k] = new } }
                }
            }
            let mut q = s.concat();
            if n(20) == 0 {
                q.pop();
            }
            let mut leaves: Vec<(W32, W32, W32)> = ks.iter().map(|k| (*k, w32(&t.get(&(*k).into()).unwrap()), h(&[k]))).collect();
            let lib = |after: bool| {
                let l = leaves.iter().map(|x| (x.0.into(), if after { x.2 } else { x.1 }.into())).collect();
                CompiledMerkleProof(q.clone()).compute_root::<Hh>(l).ok().map(|r| w32(&r))
            };
            let want = match (lib(false), lib(true)) {
                (Some(a), Some(b)) if fits(&q) => { taken += 1; Some((a, b)) }
                (Some(_), Some(_)) => { unfit += 1; None }
                (None, None) => { refused += 1; None }
                _ => panic!("the library read one proof in two ways"),
            };
            assert_eq!(smt::roots(&q, &mut leaves), want, "seed {seed}");
        }
    }
    println!("taken {taken}, a sibling that does not fit {unfit}, refused {refused}");
    assert!(taken > 1000 && unfit > 50 && refused > 5000);
}
