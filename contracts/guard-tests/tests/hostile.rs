//! What SPEC.md sections 3 and 6 ask of proofs: a proof shows the value an entry has and no other, and a
//! number has one content.
mod world;
use sparse_merkle_tree::CompiledMerkleProof;
use world::*;

const X: W32 = [0x77; 32];

/// The root a proof leads to, computed apart from the guard.
fn root_of(p: &[u8], leaves: &[(W32, W32)]) -> Option<W32> {
    let l = leaves.iter().map(|(k, v)| ((*k).into(), (*v).into())).collect();
    CompiledMerkleProof(p.to_vec()).compute_root::<Hh>(l).ok().map(|r| w32(&r))
}
/// The offset and the opcode of every step of a proof.
fn ops(p: &[u8]) -> Vec<(usize, u8)> {
    let (mut v, mut i) = (vec![], 0);
    while i < p.len() {
        v.push((i, p[i]));
        i += match p[i] { 0x50 => 33, 0x51 => 66, 0x4f => 2, _ => 1 };
    }
    v
}

// ---------- through the guard ----------

/// A sibling has no zero bit outside the heights of its run.
#[test]
fn a_sibling_no_tree_has_is_refused() {
    let mut w = World::new();
    let alice = w.alice.clone();
    let mut e = w.event(terms(0));
    e.max = 500;
    w.set(e.key(), e.value());
    let mut n = 0;
    for i in 1u8..60 {
        w.set(h(&[&[i]]), X);
        let a = w.issue(&e, &[X]);
        let (p, root) = (proof_of(&w.t, &[a.ch[0].0, a.ch[1].0]), w32(w.t.root()));
        let before = [(a.ch[0].0, e.value()), (a.ch[1].0, ZERO)];
        for (at, _) in ops(&p).into_iter().filter(|o| o.1 == 0x51) {
            for b in 0..256 {
                let mut q = p.clone();
                q[at + 34 + b / 8] ^= 1 << (b % 8);
                if n < 200 && root_of(&q, &before) == Some(root) {
                    let o = Opt { root_after: root_of(&q, &a.ch), proof: Some(q), ..Default::default() };
                    w.no(21, &alice, &[a.clone()], o);
                    n += 1;
                }
            }
        }
        w.ok(&alice, &[a], Opt::default());
        e.issued += 1;
    }
    assert!(n > 20, "only {n} siblings tried");
}


/// The root after an action is the tree's own, in whichever way a sibling is written.
#[test]
fn the_root_after_is_always_the_trees() {
    let (mut same, mut new) = (0, 0);
    for i in 1..40u8 {
        let mut w = World::new();
        let (alice, bob) = (w.alice.clone(), w.bob.clone());
        for j in 1..=i {
            w.set(h(&[&[j]]), [j; 32]);
        }
        let mut e = w.event(terms(0));
        let b = w.badge(&mut e, hash(&bob)).at(&Sale::fixed([7; 32], 5));
        w.set(b.key(), b.value());
        let plain = |p: &[u8], at: usize| {
            let d = h(&[&[2], &p[at + 2..at + 66], &p[at + 1..at + 2]]);
            [&p[..at], &[0x50], &d, &p[at + 66..]].concat()
        };
        // unlist
        let a = w.owner_act(5, &b, &[], &[0xff], b.to(b.owner).value());
        let p = proof_of(&w.t, &[b.key()]);
        for (at, _) in ops(&p).into_iter().filter(|o| o.1 == 0x51) {
            // `run` leaves the tree's own root in the output
            w.ok(&bob, &[a.clone()], Opt { proof: Some(plain(&p, at)), ..Default::default() });
            assert_eq!(root_of(&plain(&p, at), &a.ch), Some(w32(w.t.root())));
            w.set(b.key(), b.value());
            same += 1;
        }
        // an entry that is empty before
        let (a, _) = w.create(&alice, X, 1, &terms(0), 2, b"{}");
        let p = proof_of(&w.t, &[a.ch[0].0]);
        for (at, _) in ops(&p).into_iter().filter(|o| o.1 == 0x51) {
            // the first sibling is the one that meets the empty entry
            let q = plain(&p, at);
            let first = ops(&p).iter().find(|o| o.1 == 0x50 || o.1 == 0x51).unwrap().0 == at;
            let o = Opt { proof: Some(q), ..Default::default() };
            if first {
                w.no(21, &alice, &[a.clone()], o);
                new += 1;
            }
        }
    }
    assert!(same > 20 && new > 5, "{same} {new}");
}

/// A number is proven only at the depth of the event's `max`.
#[test]
fn a_number_has_one_place() {
    let mut w = World::new();
    let bob = w.bob.clone();
    let leaf = |n: u32, c: &W32| h(&[&[0], &n.to_le_bytes(), c]);
    let (a, b, x) = ([0xaa; 32], [0xbb; 32], [1; 32]);
    let left = h(&[&[1], &x, &leaf(2, &b)]);
    let dna = h(&[&[1], &left, &leaf(2, &a)]);
    for (max, shallow, deep) in [(2, true, false), (3, false, true), (4, false, true), (5, false, false)] {
        let e = Event { issued: 1, max, ..w.event(Terms { dna, ..terms(1) }) };
        let one = w.mint(&e, X, a, &[left], 0);
        let two = w.mint(&e, X, b, &[x, leaf(2, &a)], 0);
        for (m, good) in [(one, shallow), (two, deep)] {
            w.set(e.key(), e.value());
            w.set(m.ch[1].0, ZERO);
            if good {
                w.ok(&bob, &[m], Opt::default());
            } else {
                w.no(34, &bob, &[m], Opt::default());
            }
        }
    }
    // an event of one: the root is the leaf
    let e = Event { max: 1, ..w.event(Terms { dna: leaf(1, &a), ..terms(1) }) };
    w.set(e.key(), e.value());
    w.set(Badge { id: e.id, n: 1, owner: X, content: a, seq: 0, rules: [0; 3], listing: ZERO }.key(), ZERO);
    w.no(34, &bob, &[w.mint(&e, X, a, &[X], 0)], Opt::default());
    w.ok(&bob, &[w.mint(&e, X, a, &[], 0)], Opt::default());
    // the most an event can have: 32 hashes
    let last = u32::MAX;
    let path = vec![X; 32];
    let dna = (0..32).fold(leaf(last, &a), |d, i| if (last - 1) >> i & 1 == 0 { h(&[&[1], &d, &X]) } else { h(&[&[1], &X, &d]) });
    let e = Event { max: last, issued: last - 1, ..w.event(Terms { dna, ..terms(1) }) };
    w.set(e.key(), e.value());
    w.no(34, &bob, &[w.mint(&e, X, a, &path[..31], 0)], Opt::default());
    w.ok(&bob, &[w.mint(&e, X, a, &path, 0)], Opt::default());
}
