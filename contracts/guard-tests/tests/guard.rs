//! The guard judged alone, section by section of SPEC.md. Every refusal has one thing wrong, and
//! the roots and the heat of its transaction are those the actions lead to.
mod world;
use world::*;

const OPEN: u8 = 1;
const BOUND: u8 = 2;
const REVOCABLE: u8 = 4;
const RECOVERABLE: u8 = 8;
const MUTABLE: u8 = 16;
const X: W32 = [0x77; 32];
/// Where `old_listing` starts in actions 15 and 16: after the head and the owner.
const OLD_LISTING: usize = 1 + 75 + 32;

fn none() -> Opt {
    Opt::default()
}
/// `a` with the bytes at `at` replaced by `new`.
fn with(a: &Act, at: usize, new: &[u8]) -> Act {
    let mut a = a.clone();
    a.f[at..at + new.len()].copy_from_slice(new);
    a
}
/// `a` with another value after it for its entry `i`.
fn ends(a: &Act, i: usize, v: W32) -> Act {
    let mut a = a.clone();
    a.ch[i].1 = v;
    a
}
fn who(w: &World) -> (Script, Script, Script) {
    (w.alice.clone(), w.bob.clone(), w.carol.clone())
}

// ---------- 1 create ----------

#[test]
fn create() {
    let mut w = World::new();
    let (alice, _, carol) = who(&w);
    let all = Terms { flags: 29, royalty: 5000, price: (1 << 96) - 1, currency: X, dna: ZERO };
    for (iss, t) in [(ZERO, terms(0)), (hash(&carol), all.clone()), (X, terms(31)), (X, Terms { dna: X, ..terms(15) })] {
        let (a, _) = w.create(&alice, iss, 1, &t, 2, b"{}");
        w.ok(&alice, &[a.clone()], none());
        // the same id twice: the entry is not empty any more
        w.no(21, &alice, &[a.clone()], none());
        w.set(a.ch[0].0, ZERO);
    }
    let big = vec![b'x'; 65537];
    let (a, _) = w.create(&alice, X, 1, &all, 65536, &big[..65536]);
    w.ok(&alice, &[a.clone()], none());
    w.set(a.ch[0].0, ZERO);
    for (code, max, len, data) in [(23, 0, 2, &b"{}"[..]), (31, 1, 0, b""), (31, 1, 65537, &big)] {
        let (a, _) = w.create(&alice, X, max, &all, len, data);
        w.no(code, &alice, &[a], none());
    }
    let bad = [
        terms(32),
        Terms { royalty: 5001, ..terms(0) },
        Terms { royalty: 1, ..terms(BOUND) },
        Terms { price: 1, ..terms(0) },
        Terms { currency: X, ..terms(OPEN) },
        Terms { price: 1 << 96, ..terms(OPEN) },
        Terms { dna: X, ..terms(MUTABLE) },
    ];
    for t in bad {
        let (a, _) = w.create(&alice, X, 1, &t, 2, b"{}");
        w.no(32, &alice, &[a], none());
    }
    // the tree gets another issuer than the one in the action
    let (a, e) = w.create(&alice, X, 1, &all, 2, b"{}");
    w.no(22, &alice, &[ends(&a, 0, Event { iss: ZERO, ..e }.value())], none());
    w.no(16, &alice, &[with(&a, 0, &[0])], none());
    w.no(16, &alice, &[with(&a, 0, &[17])], none());
    // cut short
    let (a, _) = w.create(&alice, X, 1, &all, 3, b"{}");
    w.no(15, &alice, &[a], Opt { proof: Some(vec![]), ..none() });
}

// ---------- 2 issue ----------

#[test]
fn issue() {
    let mut w = World::new();
    let (alice, bob, carol) = who(&w);
    for flags in [BOUND | REVOCABLE, 31, 0, 28] {
        let mut e = w.event(terms(flags));
        w.ok(&alice, &[w.issue(&e, &[X, X])], none());
        e.issued = 2;
        w.ok(&carol, &[w.issue(&e, &[X])], none());
        e.issued = 3;
        let a = w.issue(&e, &[X]);
        w.no(58, &bob, &[a.clone()], none());
        // rules that are not the terms' flags without the open bit
        let b = Badge { id: e.id, n: 4, owner: X, content: [4; 32], seq: 0, rules: [e.terms.rules()[0] ^ 4, 0, 0], listing: ZERO };
        w.no(22, &alice, &[ends(&a, 1, b.value())], none());
        // fields the event does not have
        w.no(21, &bob, &[w.issue(&Event { org: hash(&bob), ..e.clone() }, &[X])], none());
        w.no(21, &bob, &[w.issue(&Event { iss: hash(&bob), ..e.clone() }, &[X])], none());
        // no issuer: only the organizer
        e.iss = ZERO;
        w.set(e.key(), e.value());
        w.no(58, &carol, &[w.issue(&e, &[X])], none());
        w.ok(&alice, &[w.issue(&e, &[X])], none());
    }
    let mut e = w.event(terms(8));
    e.max = 100;
    w.set(e.key(), e.value());
    w.no(26, &alice, &[w.issue(&e, &[X, ZERO])], none());
    w.no(25, &alice, &[w.issue(&e, &[])], none());
    w.no(25, &alice, &[w.issue(&e, &[X; 33])], none());
    w.ok(&alice, &[w.issue(&e, &[X; 32])], none());
    (e.issued, e.max) = (32, 34);
    w.set(e.key(), e.value());
    w.no(24, &alice, &[w.issue(&e, &[X; 3])], none());
    w.ok(&alice, &[w.issue(&e, &[X; 2])], none());
    // the sum of issued and n does not wrap
    (e.issued, e.max) = (u32::MAX, u32::MAX);
    w.set(e.key(), e.value());
    w.no(24, &alice, &[w.issue(&e, &[X])], none());
    // committed contents: the leaf of number 41 alone
    (e.issued, e.max) = (40, 50);
    e.max = 50;
    let mut dna = h(&[&[0], &41u32.to_le_bytes(), &[41; 32]]);
    let mut path = vec![];
    // number 41 has place 40 of 64: 101000 in binary
    for (i, right) in [false, false, false, true, false, true].into_iter().enumerate() {
        let other = [i as u8; 32];
        dna = if right { h(&[&[1], &other, &dna]) } else { h(&[&[1], &dna, &other]) };
        path.push(other);
    }
    e.terms.dna = dna;
    w.set(e.key(), e.value());
    // the path comes last in an issue of one badge
    let proven = |w: &World, e: &Event, path: &[W32]| {
        let mut a = w.issue(e, &[X]);
        assert_eq!(a.f.pop(), Some(0));
        a.f.push(path.len() as u8);
        a.f.extend(path.concat());
        a
    };
    let a = proven(&w, &e, &path);
    w.no(34, &alice, &[proven(&w, &e, &path[..5])], none());
    w.no(34, &alice, &[w.issue(&e, &[X])], none());
    w.ok(&alice, &[a], none());
    e.issued = 41;
    w.no(34, &alice, &[proven(&w, &e, &path)], none());
}

// ---------- 6 fill ----------

#[test]
fn fill() {
    let mut w = World::new();
    let (alice, bob, carol) = who(&w);
    let (kid, s) = (Key::secp(8).owner(), Sale::fixed(hash(&carol), 1000 * CKB as u128));
    let mut e = w.event(terms(REVOCABLE | MUTABLE));
    let b = w.badge(&mut e, hash(&carol));
    let paid = outs(&[pays(&carol, 1000 * CKB)]);
    // to the actor, to someone else, to a key owner; with `only` naming who receives
    for (to, only) in [(hash(&bob), ZERO), (hash(&alice), ZERO), (kid, ZERO), (kid, kid)] {
        let s = Sale { only, ..s.clone() };
        w.set(b.key(), b.at(&s).value());
        w.ok(&bob, &[w.fill(&b, &s, to, 9, 1, None)], paid.clone());
        assert_eq!(w.get(b.key()), b.to(to).value());
    }
    // not for sale, or for sale on other terms
    for now in [b.clone(), b.at(&Sale { start: 2000, end: 2000, ..s.clone() })] {
        w.set(b.key(), now.value());
        w.no(21, &bob, &[w.fill(&b, &s, kid, 0, 1, None)], paid.clone());
    }
    // `only` is the actor, and the badge goes to another
    let mine = Sale { only: hash(&bob), ..s.clone() };
    w.set(b.key(), b.at(&mine).value());
    w.no(47, &bob, &[w.fill(&b, &mine, kid, 0, 1, None)], paid.clone());
    w.ok(&alice, &[w.fill(&b, &mine, hash(&bob), 0, 1, None)], paid.clone());
    w.set(b.key(), b.at(&s).value());
    let a = w.fill(&b, &s, kid, 0, 1, None);
    w.no(26, &bob, &[w.fill(&b, &s, ZERO, 0, 1, None)], paid.clone());
    w.no(27, &bob, &[a.clone()], outs(&[pays(&carol, 1000 * CKB - 1)]));
    // the badge ends with the actor although `to` is another
    w.no(22, &bob, &[ends(&a, 0, b.to(hash(&bob)).value())], paid.clone());
    // the listing stays in the value
    w.no(22, &bob, &[ends(&a, 0, b.to(kid).at(&s).value())], paid.clone());
    // no seller
    let ghost = Badge { owner: ZERO, n: 9, ..b.clone() };
    w.set(ghost.key(), ghost.at(&s).value());
    w.no(26, &bob, &[w.fill(&ghost, &s, kid, 0, 1, None)], paid.clone());
    // a falling price: half way down at t = 1500
    let f = Sale { end: 500 * CKB as u128, t0: 1000, t1: 2000, ..s.clone() };
    w.set(b.key(), b.at(&f).value());
    let a = w.fill(&b, &f, kid, 0, 1, None);
    w.no(48, &bob, &[a.clone()], paid.clone());
    w.no(27, &bob, &[a.clone()], Opt { headers: vec![1500], ..outs(&[pays(&carol, 750 * CKB - 1)]) });
    w.ok(&bob, &[a], Opt { headers: vec![1500], ..outs(&[pays(&carol, 750 * CKB)]) });
}

#[test]
fn fill_with_a_royalty_and_of_a_bound_badge() {
    let mut w = World::new();
    let (alice, bob, carol) = who(&w);
    let s = Sale::fixed(hash(&carol), 1000 * CKB as u128);
    let two = |x: u64, y: u64| outs(&[pays(&carol, x * CKB), pays(&alice, y * CKB)]);
    let mut e = w.event(Terms { royalty: 1000, ..terms(RECOVERABLE) });
    let b = w.badge(&mut e, hash(&carol));
    for gone in [ZERO, X] {
        e.gone = gone;
        w.set(e.key(), e.value());
        w.set(b.key(), b.at(&s).value());
        let a = w.fill(&b, &s, X, 0, 1, Some((&e, 2)));
        w.no(27, &bob, &[a.clone()], two(900, 99));
        w.no(27, &bob, &[w.fill(&b, &s, X, 0, 1, Some((&e, 1)))], two(900, 100));
        w.ok(&bob, &[a], two(900, 100));
    }
    // the event's terms are not the badge's rules
    let mut e = w.event(Terms { royalty: 1000, ..terms(MUTABLE) });
    let mut c = w.badge(&mut e, hash(&carol));
    c.rules[0] = MUTABLE | REVOCABLE;
    w.set(c.key(), c.at(&s).value());
    w.no(32, &bob, &[w.fill(&c, &s, X, 0, 1, Some((&e, 2)))], two(900, 100));
    // bound, with every other flag
    let mut e = w.event(terms(30));
    let d = w.badge(&mut e, hash(&carol));
    w.set(d.key(), d.at(&s).value());
    w.no(45, &bob, &[w.fill(&d, &s, X, 0, 1, None)], two(1000, 100));
}

// ---------- 8 mint ----------

#[test]
fn mint() {
    let mut w = World::new();
    let (alice, bob, _) = who(&w);
    let kid = Key::pass(3).owner();
    let mut e = w.event(Terms { price: 100 * CKB as u128, ..terms(OPEN | REVOCABLE | RECOVERABLE) });
    let paid = outs(&[pays(&alice, 100 * CKB)]);
    w.ok(&bob, &[w.mint(&e, kid, ZERO, &[], 1)], paid.clone());
    e.issued = 1;
    let a = w.mint(&e, kid, ZERO, &[], 1);
    w.no(26, &bob, &[w.mint(&e, ZERO, ZERO, &[], 1)], paid.clone());
    w.no(34, &bob, &[w.mint(&e, kid, X, &[], 1)], paid.clone());
    w.no(27, &bob, &[a.clone()], outs(&[pays(&alice, 100 * CKB - 1)]));
    w.no(27, &bob, &[a.clone()], outs(&[pays(&bob, 100 * CKB)]));
    // the badge ends with the actor although `to` is another
    let b = Badge { id: e.id, n: 2, owner: hash(&bob), content: ZERO, seq: 0, rules: e.terms.rules(), listing: ZERO };
    w.no(22, &bob, &[ends(&a, 1, b.value())], paid.clone());
    e.issued = 10;
    w.set(e.key(), e.value());
    w.no(24, &bob, &[w.mint(&e, kid, ZERO, &[], 1)], paid);
    let shut = w.event(terms(RECOVERABLE));
    w.no(33, &bob, &[w.mint(&shut, kid, ZERO, &[], 1)], none());
    // committed contents, two leaves
    let leaf = |n: u32, c: &W32| h(&[&[0], &n.to_le_bytes(), c]);
    let (l1, l2) = (leaf(1, &X), leaf(2, &[8; 32]));
    let e = Event { max: 2, ..w.event(Terms { dna: h(&[&[1], &l1, &l2]), ..terms(OPEN) }) };
    w.set(e.key(), e.value());
    w.no(34, &bob, &[w.mint(&e, kid, [8; 32], &[l2], 0)], none());
    w.ok(&bob, &[w.mint(&e, kid, X, &[l2], 0)], none());
    w.ok(&bob, &[w.mint(&Event { issued: 1, ..e }, kid, [8; 32], &[l1], 0)], none());
}

// ---------- 11 export event, 12 import event, 13 import badge ----------

#[test]
fn export_event() {
    let mut w = World::new();
    let (alice, bob, carol) = who(&w);
    let e = w.event(terms(31));
    let a = w.export_event(&e, X);
    w.no(58, &bob, &[a.clone()], none());
    w.no(58, &carol, &[a.clone()], none());
    w.no(42, &alice, &[w.export_event(&e, ZERO)], none());
    w.no(42, &alice, &[w.export_event(&e, w.me())], none());
    w.no(21, &bob, &[w.export_event(&Event { org: hash(&bob), ..e.clone() }, X)], none());
    w.ok(&alice, &[a.clone()], none());
    w.no(21, &alice, &[a], none());
}

#[test]
fn import_event() {
    let mut w = World::new();
    let (alice, bob, carol) = who(&w);
    let me = w.me();
    let old = Event { id: [6; 32], org: hash(&alice), iss: hash(&carol), from: X, max: 9, issued: 3, meta: [2; 32], terms: terms(28), gone: me };
    let mut o = Other::new(&mut w, 1);
    o.set(old.key(), old.value());
    o.set(X, X);
    let dep = |d: OutPoint| Opt { deps: vec![d], ..none() };
    let good = dep(o.cell(&mut w, 3));
    let a = w.import_event(&old, &o, 0);
    w.no(58, &bob, &[a.clone()], good.clone());
    w.no(58, &carol, &[a.clone()], good.clone());
    let v2 = dep(o.cell(&mut w, 2));
    w.no(49, &alice, &[a.clone()], v2);
    w.no(49, &alice, &[w.import_event(&old, &o, 1)], good.clone());
    // `max` and `issued` as the source has them
    for (id, max, issued, code) in [(11, 0, 0, 23), (12, 9, 10, 24), (13, 9, 9, 0), (14, 1, 0, 0)] {
        let e = Event { id: [id; 32], max, issued, ..old.clone() };
        let mut s = Other::new(&mut w, id);
        s.set(e.key(), e.value());
        let (a, d) = (w.import_event(&e, &s, 0), dep(s.cell(&mut w, 3)));
        if code == 0 {
            w.ok(&alice, &[a], d);
        } else {
            w.no(code, &alice, &[a], d);
        }
    }
    // another issuer than the source has
    w.no(49, &alice, &[w.import_event(&Event { iss: ZERO, ..old.clone() }, &o, 0)], good.clone());
    // it left for another shard
    let mut p = Other::new(&mut w, 1);
    p.set(old.key(), old.exported(&X));
    let elsewhere = dep(p.cell(&mut w, 3));
    w.no(49, &alice, &[w.import_event(&old, &p, 0)], elsewhere);
    // the source is this shard
    let mut own = Other { t: Tree::default(), script: w.ty.clone() };
    own.set(old.key(), old.value());
    let c = dep(own.cell(&mut w, 3));
    w.no(49, &alice, &[w.import_event(&old, &own, 0)], c);
    w.ok(&alice, &[a.clone()], good.clone());
    w.no(21, &alice, &[a], good);
}

#[test]
fn import_badge() {
    let mut w = World::new();
    let (alice, bob, _) = who(&w);
    let me = w.me();
    let mut o = Other::new(&mut w, 1);
    let (id, src) = ([6; 32], o.hash());
    let mut e = Event { id: h(&[b"i", &src, &id]), org: hash(&alice), iss: ZERO, from: src, max: 9, issued: 3, meta: [2; 32], terms: terms(30), gone: ZERO };
    let old = Badge { id, n: 3, owner: X, content: [4; 32], seq: 7, rules: e.terms.rules(), listing: ZERO };
    // the source holds what each false claim says, so that only the claim is wrong
    let odd = [Badge { n: 0, ..old.clone() }, Badge { n: 4, ..old.clone() }, Badge { n: 2, owner: ZERO, ..old.clone() }, Badge { n: 1, rules: [2, 0, 0], ..old.clone() }];
    for b in odd.iter().chain([&old]) {
        o.set(b.key(), b.exported(&me));
    }
    w.set(e.key(), e.value());
    let dep = Opt { deps: vec![o.cell(&mut w, 3)], ..none() };
    for (b, code) in odd.iter().zip([24, 24, 26, 49]) {
        w.no(code, &bob, &[w.import_badge(&e, b, &o, 0, &[])], dep.clone());
    }
    w.no(49, &bob, &[w.import_badge(&e, &Badge { owner: hash(&bob), ..old.clone() }, &o, 0, &[])], dep.clone());
    w.no(34, &bob, &[w.import_badge(&e, &old, &o, 0, &[X])], dep.clone());
    let here = Event { from: ZERO, ..e.clone() };
    w.set(here.key(), here.value());
    w.no(49, &bob, &[w.import_badge(&here, &old, &o, 0, &[])], dep.clone());
    // by anyone, also after the event left again
    e.gone = [9; 32];
    w.set(e.key(), e.value());
    w.no(21, &bob, &[w.import_badge(&Event { gone: ZERO, ..e.clone() }, &old, &o, 0, &[])], dep.clone());
    let a = w.import_badge(&e, &old, &o, 0, &[]);
    w.ok(&bob, &[a.clone()], dep.clone());
    w.no(21, &bob, &[a], dep);
}

// ---------- 14 hand over ----------

#[test]
fn hand_over() {
    let mut w = World::new();
    let (alice, bob, carol) = who(&w);
    let e = w.event(Terms { price: 100 * CKB as u128, ..terms(OPEN) });
    let shown = outs(&[pays(&bob, 61 * CKB)]);
    let a = w.hand_over(&e, hash(&bob), ZERO, 1);
    w.no(58, &bob, &[a.clone()], shown.clone());
    w.no(58, &carol, &[a.clone()], shown.clone());
    w.no(26, &alice, &[w.hand_over(&e, ZERO, X, 1)], shown.clone());
    w.no(16, &alice, &[w.hand_over(&e, e.org, e.iss, 1)], outs(&[pays(&alice, 61 * CKB)]));
    w.no(27, &alice, &[a.clone()], none());
    w.no(27, &alice, &[a.clone()], outs(&[pays(&carol, 61 * CKB)]));
    let (c, _) = pays(&bob, 100 * CKB);
    w.no(27, &alice, &[a.clone()], outs(&[(c.clone(), vec![1].into())]));
    let typed = c.as_builder().type_(Some(carol.clone()).pack()).build();
    w.no(27, &alice, &[a.clone()], outs(&[(typed, Bytes::new())]));
    w.no(22, &alice, &[ends(&a, 0, Event { org: hash(&bob), ..e.clone() }.value())], shown.clone());
    w.ok(&alice, &[a], shown);
    // an event that left is handed over too, and stays exported to the same place
    let left = Event { id: [4; 32], gone: X, ..e.clone() };
    w.set(left.key(), left.value());
    let a = w.hand_over(&left, hash(&bob), left.iss, 1);
    let shown = outs(&[pays(&bob, 61 * CKB)]);
    w.no(58, &bob, &[a.clone()], shown.clone());
    let new = Event { org: hash(&bob), ..left.clone() };
    w.no(22, &alice, &[ends(&a, 0, Event { gone: ZERO, ..new.clone() }.value())], shown.clone());
    w.no(21, &alice, &[w.hand_over(&Event { gone: ZERO, ..left.clone() }, hash(&bob), left.iss, 1)], shown.clone());
    w.no(21, &alice, &[w.hand_over(&Event { gone: [8; 32], ..left.clone() }, hash(&bob), left.iss, 1)], shown.clone());
    w.ok(&alice, &[a], shown);
    w.no(21, &bob, &[w.issue(&Event { gone: ZERO, ..new.clone() }, &[X])], none());
    // the new one has every power, the old one and the old issuer none
    let mut e = Event { org: hash(&bob), iss: ZERO, ..e };
    w.no(58, &alice, &[w.issue(&e, &[X])], none());
    w.no(58, &carol, &[w.issue(&e, &[X])], none());
    w.ok(&bob, &[w.issue(&e, &[X])], none());
    e.issued = 1;
    w.no(27, &carol, &[w.mint(&e, X, ZERO, &[], 1)], outs(&[pays(&alice, 100 * CKB)]));
    w.ok(&carol, &[w.mint(&e, X, ZERO, &[], 1)], outs(&[pays(&bob, 100 * CKB)]));
    e.issued = 2;
    // the issuer alone: the index is ignored and does not count for the next payment
    let i = Event { iss: hash(&alice), ..e.clone() };
    let acts = [w.hand_over(&e, e.org, i.iss, 9), w.mint(&i, X, ZERO, &[], 1)];
    w.ok(&bob, &acts, outs(&[pays(&bob, 100 * CKB)]));
    let i = Event { issued: 3, ..i };
    w.ok(&alice, &[w.issue(&i, &[X])], none());
    // a hand over's output counts: the next payment is at a later index
    let i = Event { issued: 4, ..i };
    let j = Event { org: hash(&carol), ..i.clone() };
    let two = outs(&[pays(&carol, 100 * CKB), pays(&carol, 100 * CKB)]);
    let acts = |w: &World, at| [w.hand_over(&i, j.org, i.iss, 1), w.mint(&j, X, ZERO, &[], at)];
    w.no(27, &bob, &acts(&w, 1), two.clone());
    w.ok(&bob, &acts(&w, 2), two);
}

// ---------- 15 revoke ----------

#[test]
fn revoke() {
    let mut w = World::new();
    let (alice, bob, carol) = who(&w);
    let s = Sale::fixed(X, 5);
    for flags in [REVOCABLE, REVOCABLE | BOUND] {
        let mut e = w.event(terms(flags));
        for gone in [ZERO, X] {
            e.gone = ZERO;
            let mut b = w.badge(&mut e, hash(&bob));
            e.gone = gone;
            w.set(e.key(), e.value());
            // the last seq can still end
            b.seq = u32::MAX;
            let plain = b.clone();
            b = b.at(&s);
            w.set(b.key(), b.value());
            let a = w.revoke(&b, &e);
            w.no(58, &bob, &[a.clone()], none());
            w.no(58, &carol, &[a.clone()], none());
            w.no(21, &bob, &[w.revoke(&b, &Event { org: hash(&bob), ..e.clone() })], none());
            w.no(21, &alice, &[with(&a, OLD_LISTING, &ZERO)], none());
            w.no(21, &alice, &[w.revoke(&Badge { owner: X, ..b.clone() }, &e)], none());
            w.no(22, &alice, &[ends(&a, 0, [0xff; 32])], none());
            w.ok(&alice, &[a.clone()], none());
            assert_eq!(w.get(b.key()), [0xfe; 32]);
            w.no(21, &alice, &[a], none());
            w.no(21, &bob, &[w.owner_act(7, &plain, &[], &[0xff], [0xff; 32])], none());
        }
    }
    let mut e = w.event(terms(31 & !REVOCABLE));
    let b = w.badge(&mut e, hash(&bob));
    w.no(59, &alice, &[w.revoke(&b, &e)], none());
    let mut e = w.event(terms(28));
    let b = w.badge(&mut e, ZERO);
    w.no(26, &alice, &[w.revoke(&b, &e)], none());
    let odd = Badge { owner: X, rules: [REVOCABLE, 0, 0], ..b };
    w.set(odd.key(), odd.value());
    w.no(32, &alice, &[w.revoke(&odd, &e)], none());
}

// ---------- 16 amend ----------

#[test]
fn amend() {
    let mut w = World::new();
    let (alice, bob, carol) = who(&w);
    let s = Sale::fixed(X, 5);
    for flags in [RECOVERABLE | MUTABLE, RECOVERABLE | MUTABLE | BOUND] {
        let mut e = w.event(terms(flags));
        let mut b = w.badge(&mut e, hash(&bob));
        for gone in [ZERO, X] {
            e.gone = gone;
            w.set(e.key(), e.value());
            // the owner alone, both, the content alone
            for (owner, content) in [(X, b.content), (hash(&carol), [gone[0] ^ 1; 32]), (hash(&carol), [gone[0] ^ 2; 32])] {
                b = b.at(&s);
                w.set(b.key(), b.value());
                let a = w.amend(&b, owner, content, &e);
                w.no(58, &bob, &[a.clone()], none());
                w.no(58, &carol, &[a.clone()], none());
                w.no(21, &alice, &[with(&a, OLD_LISTING, &ZERO)], none());
                w.no(22, &alice, &[ends(&a, 0, Badge { content, ..b.to(owner) }.at(&s).value())], none());
                w.ok(&alice, &[a.clone()], none());
                b = Badge { content, ..b.to(owner) };
                assert_eq!(w.get(b.key()), b.value());
                w.no(21, &alice, &[a], none());
            }
        }
        w.no(16, &alice, &[w.amend(&b, b.owner, b.content, &e)], none());
        w.no(26, &alice, &[w.amend(&b, ZERO, X, &e)], none());
        // the seq stays
        let a = w.amend(&b, X, X, &e);
        w.no(22, &alice, &[ends(&a, 0, Badge { owner: X, content: X, ..b.clone() }.value())], none());
        let last = Badge { seq: u32::MAX, ..b.clone() };
        w.set(last.key(), last.value());
        w.no(56, &alice, &[w.amend(&last, X, X, &e)], none());
        let ghost = Badge { owner: ZERO, ..b.clone() };
        w.set(ghost.key(), ghost.value());
        w.no(26, &alice, &[w.amend(&ghost, X, X, &e)], none());
        let odd = Badge { rules: [flags ^ REVOCABLE, 0, 0], ..b };
        w.set(odd.key(), odd.value());
        w.no(32, &alice, &[w.amend(&odd, X, X, &e)], none());
    }
    // each power needs its own flag
    let mut e = w.event(terms(31 & !RECOVERABLE));
    let b = w.badge(&mut e, hash(&bob));
    w.no(59, &alice, &[w.amend(&b, X, b.content, &e)], none());
    w.no(59, &alice, &[w.amend(&b, X, X, &e)], none());
    w.ok(&alice, &[w.amend(&b, b.owner, X, &e)], none());
    let mut e = w.event(terms(31 & !MUTABLE));
    let b = w.badge(&mut e, hash(&bob));
    w.no(59, &alice, &[w.amend(&b, b.owner, X, &e)], none());
    w.no(59, &alice, &[w.amend(&b, X, X, &e)], none());
    w.ok(&alice, &[w.amend(&b, X, b.content, &e)], none());
}

// ---------- the owner's actions, and the rules in the head ----------

#[test]
fn owner_actions_by_the_actor_and_by_a_key() {
    let mut w = World::new();
    let (alice, bob, _) = who(&w);
    let s = Sale::fixed(X, 7);
    let l = |t: &str, v: &W32| format!("{t}: {}\n", hx(v));
    let mut e = w.event(terms(28));
    for key in [None, Some(Key::secp(8)), Some(Key::pass(8))] {
        let owner = key.as_ref().map_or(hash(&bob), |k| k.owner());
        let actor = if key.is_some() { &alice } else { &bob };
        for until in [0, 2000] {
            let sign = |w: &World, action: &str, b: &Badge, lines: &str| key.as_ref().map_or(vec![0xff], |k| k.sign(&w.text(action, b, lines, until), until));
            let o = Opt { born: Some(1999), ..none() };
            let b = w.badge(&mut e, owner);
            let t = sign(&w, "list", &b, &format!("price: 7\ncurrency: shannon (100000000 is 1 CKB)\n{}", l("pay to", &X)));
            w.ok(actor, &[w.owner_act(4, &b, &s.bytes(), &t, b.to(owner).at(&s).value())], o.clone());
            // listing again, over the listing there is
            let b = b.to(owner).at(&s);
            let t = sign(&w, "list", &b, &format!("price: 7\ncurrency: shannon (100000000 is 1 CKB)\n{}", l("pay to", &X)));
            let a = w.owner_act(4, &b, &s.bytes(), &t, b.to(owner).at(&s).value());
            w.no(21, actor, &[with(&a, 1 + 75, &ZERO)], o.clone());
            w.no(22, actor, &[ends(&a, 0, b.to(owner).value())], o.clone());
            w.ok(actor, &[a], o.clone());
            let b = b.to(owner).at(&s);
            let t = sign(&w, "unlist", &b, "");
            w.ok(actor, &[w.owner_act(5, &b, &[], &t, b.to(owner).value())], o.clone());
            let b = b.to(owner);
            let t = sign(&w, "transfer", &b, &l("to", &owner));
            let a = w.owner_act(3, &b, &owner, &t, b.to(owner).value());
            if key.is_some() {
                // signed for another owner; and too late
                let code = if matches!(key, Some(Key::Pass(_))) { 43 } else { 37 };
                w.no(code, actor, &[w.owner_act(3, &b, &X, &t, b.to(X).value())], o.clone());
                if until != 0 {
                    w.no(44, actor, &[a.clone()], Opt { born: Some(2000), ..none() });
                }
            }
            w.ok(actor, &[a], o.clone());
            let b = b.to(owner);
            // a swap with a badge of the actor
            let c = w.badge(&mut e, hash(actor));
            // a badge for sale can be given away, and is not for sale after it
            let b = b.at(&s);
            w.set(b.key(), b.value());
            let t = sign(&w, "transfer", &b, &l("to", &owner));
            let a = w.owner_act(3, &b, &owner, &t, b.to(owner).value());
            w.no(21, actor, &[with(&a, 1 + 75, &ZERO)], o.clone());
            w.no(22, actor, &[ends(&a, 0, b.to(owner).at(&s).value())], o.clone());
            w.ok(actor, &[a], o.clone());
            let b = b.to(owner);
            // both are for sale, and neither is after it
            let (b, c) = (b.at(&s), c.at(&s));
            w.set(b.key(), b.value());
            w.set(c.key(), c.value());
            let (na, nb) = (c.to(owner), b.to(c.owner));
            let t = sign(&w, "swap", &b, &format!("for number: {}\nfor seq: 0\n{}", c.n, l("for event", &c.id)));
            let f = [&[9u8][..], &b.head(), &b.listing, &c.head(), &c.listing, &t, &[0xff]].concat();
            w.ok(actor, &[Act { f, ch: vec![(b.key(), nb.value()), (c.key(), na.value())] }], o.clone());
            // for sale when it ends or leaves
            let na = na.at(&s);
            w.set(na.key(), na.value());
            let me = w.me();
            w.no(42, actor, &[w.owner_act(10, &na, &me, &sign(&w, "export", &na, &l("to", &me)), na.exported(&me))], o.clone());
            w.no(42, actor, &[w.owner_act(10, &na, &ZERO, &sign(&w, "export", &na, &l("to", &ZERO)), na.exported(&ZERO))], o.clone());
            let a = if until == 0 {
                w.owner_act(7, &na, &[], &sign(&w, "burn", &na, ""), [0xff; 32])
            } else {
                w.owner_act(10, &na, &X, &sign(&w, "export", &na, &l("to", &X)), na.exported(&X))
            };
            w.ok(actor, &[a], o);
        }
    }
}

#[test]
fn rules_in_a_head() {
    let mut w = World::new();
    let bob = w.bob.clone();
    let mut e = w.event(terms(0));
    let b = w.badge(&mut e, hash(&bob));
    let cases = [([0, 0x88, 0x13], 0), ([28, 0, 0], 0), ([30, 0, 0], 0), ([1, 0, 0], 32), ([32, 0, 0], 32), ([64, 0, 0], 32), ([0, 0x89, 0x13], 32), ([2, 1, 0], 32), ([18, 1, 0], 32)];
    for (rules, code) in cases {
        let b = Badge { rules, ..b.clone() };
        w.set(b.key(), b.value());
        let a = w.owner_act(5, &b, &[], &[0xff], b.to(b.owner).value());
        if code == 0 {
            w.ok(&bob, &[a], none());
        } else {
            w.no(code, &bob, &[a], none())
        }
    }
    // a bound badge with other flags is not moved by its owner
    let b = Badge { rules: [30, 0, 0], ..b };
    w.set(b.key(), b.value());
    w.no(45, &bob, &[w.owner_act(3, &b, &X, &[0xff], b.to(X).value())], none());
}

// ---------- the cell, the witness, the proof ----------

#[test]
fn cell_and_actor() {
    let mut w = World::new();
    let (alice, bob, _) = who(&w);
    let (guard, any) = (w.guard.clone(), w.any.clone());
    let odd = w.ctx.build_script_with_hash_type(&guard, ScriptHashType::Data2, vec![1].into()).unwrap();
    let data1 = w.ctx.build_script_with_hash_type(&guard, ScriptHashType::Data1, Bytes::new()).unwrap();
    let plain = w.ctx.build_script_with_hash_type(&any, ScriptHashType::Data2, vec![0; 64].into()).unwrap();
    let own = w.ty.args().raw_data();
    let ty1 = w.ctx.build_script_with_hash_type(&any, ScriptHashType::Data1, own.clone()).unwrap();
    let long = w.ctx.build_script_with_hash_type(&any, ScriptHashType::Data2, [&own[..], &[0]].concat().into()).unwrap();
    let short = w.ctx.build_script_with_hash_type(&any, ScriptHashType::Data2, own.slice(..63)).unwrap();
    let e = w.event(terms(0));
    let a = [w.issue(&e, &[X])];
    let twin = (CellOutput::new_builder().capacity(CAP.pack()).lock(w.lock.clone()).type_(Some(w.ty.clone()).pack()).build(), Bytes::from(vec![3; 34]));
    let cases = [
        (14, Opt { version: Some(2), ..none() }),
        (18, Opt { extra_input: Some(bob), ..none() }),
        (20, Opt { less: 1, ..none() }),
        (39, Opt { heat_out: Some(2), ..none() }),
        (40, Opt { heat: 56, ..none() }),
        (41, Opt { heat: 16, less: 1, ..none() }),
        (50, Opt { shard_type: Some(None), ..none() }),
        (51, Opt { shard_twice: true, ..none() }),
        (52, Opt { shard_type: Some(Some(plain)), ..none() }),
        (52, Opt { shard_type: Some(Some(ty1)), ..none() }),
        (52, Opt { shard_type: Some(Some(long)), ..none() }),
        (52, Opt { shard_type: Some(Some(short)), ..none() }),
        (53, Opt { shard_lock: Some(odd), ..none() }),
        (53, Opt { shard_lock: Some(data1.clone()), ..none() }),
        (54, outs(&[twin])),
    ];
    for (code, o) in cases {
        w.no(code, &alice, &a, o);
    }
    // an actor on the guard's code is refused twice: by the shard's guard with 55, and by its own
    // lock with 53. Which one is reported depends on the order of the two locks.
    let e = w.run(&data1, &a, none()).unwrap_err();
    assert!(e.contains("error code 55 ") || e.contains("error code 53 "), "{e}");
    // only blocks cool a shard: 200 seconds, or 200 epochs, are no rest (a builder that counted them would write 1)
    for since in [0xc000_0000_0000_00c8, 0xa000_0000_0000_00c8, 0x0000_0000_0000_00c8] {
        w.no(39, &alice, &a, Opt { heat: 5, heat_out: Some(1), since, ..none() });
    }
    w.ok(&alice, &a, Opt { heat: 60, since: 0x8000_0000_0000_0003, ..none() });
}

/// The most entries a transaction can touch, in the longest witness.
#[test]
fn the_largest_witness() {
    let mut w = World::new();
    let alice = w.alice.clone();
    let mut e = w.event(terms(28));
    e.max = 5000;
    w.set(e.key(), e.value());
    let acts: Vec<Act> = (0..32).map(|i| w.issue(&Event { issued: i * 32, ..e.clone() }, &[X; 32])).collect();
    w.no(15, &alice, &acts, Opt { witness_len: Some(500_001), ..none() });
    let c = w.ok(&alice, &acts, Opt { witness_len: Some(500_000), ..none() });
    println!("1024 badges in a witness of 500000 bytes: {c} cycles");
    let more: Vec<Act> = (0..33).map(|_| acts[0].clone()).collect();
    w.no(25, &alice, &more, none());
}
