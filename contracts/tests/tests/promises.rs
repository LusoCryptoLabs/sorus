//! What SPEC.md promises to the people who use it, and what it says it does not give.
mod common;
use ckb_testtool::ckb_types::{bytes::Bytes, packed::*, prelude::*};
use common::*;
const D: fn() -> Opt = Opt::default;
const REST: u64 = 0x80 << 56;
fn one(t: T) -> (W, Ev, B, Script, Script) {
    let mut w = W::new();
    let mut e = w.event(t, 100);
    let ana = w.ana.clone();
    let b = w.give(&mut e, hash(&ana));
    let joao = w.joao.clone();
    (w, e, b, ana, joao)
}
fn last() -> (Vec<u8>, usize) { LAST.with(|l| l.borrow().clone()) }

// the cell, positions, types, other new shards
#[test]
fn positions_types_and_new_shards_beside() {
    let (mut w, _, b, ana, joao) = one(CLOSED);
    let mut b = b;
    for o in [
        Opt { last: true, ..D() },
        Opt { typed: true, ..D() },
        Opt { news: vec![ZERO, ZERO], ..D() },
        Opt { last: true, news: vec![ZERO], typed: true, since: REST | 5, heat: 9, ..D() },
        Opt { in_cap: Some(u64::MAX / 2), ..D() },
    ] {
        let a = w.transfer(&b, hash(&ana), &Who::Actor);
        w.run(&ana, &[a], o).expect("honest");
        b = b.to(hash(&ana));
    }
    let a = w.transfer(&b, hash(&joao), &Who::Actor);
    if !alone("guard") { refused(w.run(&ana, &[a], Opt { news: vec![[1; 32]], ..D() }), 13); }
    let z = key(1);
    let mut e = w.event(CLOSED, 100);
    let k = w.give(&mut e, key_owner(&z));
    let a = w.transfer(&k, hash(&ana), &Who::Key(&z, 1000));
    w.run(&ana, &[a], Opt { last: true, born: Some(999), ..D() }).expect("until, shard last");
}
#[test]
fn guard_only_in_its_own_shape() {
    use ckb_testtool::ckb_types::core::ScriptHashType;
    if alone("type") { return; }
    let (mut w, _, b, ana, joao) = one(CLOSED);
    let a = w.transfer(&b, hash(&joao), &Who::Actor);
    let args1 = w.lock.clone().as_builder().args(Bytes::from(vec![1u8]).pack()).build();
    refused(w.run(&ana, &[a.clone()], Opt { in_lock: Some(args1), ..D() }), 53);
    // the test tool only finds a lock by data hash when the scripts are named by it
    let others = if std::env::var("SHARD_UPGRADABLE").is_ok() { &[][..] } else { &[ScriptHashType::Data1, ScriptHashType::Data] };
    for t in others.iter().copied() {
        let l = Script::new_builder().code_hash(w.lock.code_hash()).hash_type(t.into()).build();
        assert!(w.run(&ana, &[a.clone()], Opt { in_lock: Some(l), ..D() }).is_err());
    }
    w.run(&ana, &[a], D()).expect("control");
}

// heat over its whole range, against the formula written from the text
#[test]
fn heat_formula_and_toll_edges() {
    let since = [0u64, REST, REST | 1, REST | 2, REST | 20, REST | 21, REST | 127, REST | 128, REST | 255, REST | 256, REST | 0x00ff_ffff_ffff_ffff, 1, 0x40 << 56 | 9, 0xa0 << 56 | 9, 0xc0 << 56 | 9, 0x81 << 56 | 9, 0x20 << 56 | 9];
    for heat in [0u8, 1, 2, 15, 16, 17, 18, 19, 40, 54, 55, 56, 57, 58, 200, 255] {
        for s in since {
            let (mut w, _, b, ana, joao) = one(CLOSED);
            let rested = if s >> 56 == 0x80 { (s & 0xff_ffff_ffff_ffff).min(255) as i64 } else { 0 };
            let next = ((heat as i64 - 2 * rested).max(0) + 1).min(255);
            let a = w.transfer(&b, hash(&joao), &Who::Actor);
            let steps = next - 16;
            let toll = if steps > 0 { 100_000u64 << steps.min(40) } else { 0 };
            let go = |w: &mut W, cap| w.run(&ana, &[a.clone()], Opt { heat, since: s, cap: Some(cap), ..D() });
            if steps > 40 { refused(go(&mut w, CAP + toll), 40); continue; }
            if toll > 0 { refused(go(&mut w, CAP + toll - 1), 41); }
            go(&mut w, CAP + toll).unwrap_or_else(|e| panic!("heat {heat} since {s:x}: {e}"));
        }
    }
}
#[test]
fn a_hot_shard_asks_a_toll_that_stays() {
    let (mut w, _, b, ana, joao) = one(CLOSED);
    let a = w.transfer(&b, hash(&joao), &Who::Actor);
    refused(w.run(&ana, &[a.clone()], Opt { heat: 26, cap: Some(CAP), ..D() }), 41);
    w.run(&ana, &[a], Opt { heat: 26, cap: Some(CAP + (100_000 << 11)), ..D() }).expect("2.048 CKB for one transfer");
}
#[test]
fn two_a_block_for_ever_three_not() {
    for per in [2, 3] {
        let (mut w, _, b, ana, _) = one(CLOSED);
        let (mut heat, mut b, mut paid) = (0u8, b, 0u64);
        for _ in 0..30 {
            for k in 0..per {
                let s = if k == 0 { REST | 1 } else { 0 };
                let next = heat.saturating_sub(if k == 0 { 2 } else { 0 }) + 1;
                let toll = if next > 16 { 100_000u64 << (next - 16) } else { 0 };
                let a = w.transfer(&b, hash(&ana), &Who::Actor);
                w.run(&ana, &[a], Opt { heat, since: s, cap: Some(CAP + toll), ..D() }).unwrap();
                b = b.to(hash(&ana));
                heat = next;
                paid += toll;
            }
        }
        println!("{per} a block, 30 blocks: heat {heat}, toll paid {paid}");
        assert_eq!(paid == 0, per == 2);
    }
}
#[test]
fn capacity_at_the_top_of_u64() {
    // ckb-testtool sums no capacities; what is judged is the scripts' own arithmetic
    let (mut w, _, b, ana, joao) = one(CLOSED);
    let a = w.transfer(&b, hash(&joao), &Who::Actor);
    let top = u64::MAX - 5;
    refused(w.run(&ana, &[a.clone()], Opt { in_cap: Some(top), cap: Some(top), heat: 16, ..D() }), 41);
    w.run(&ana, &[a], Opt { in_cap: Some(top), cap: Some(top), heat: 16, since: REST | 1, ..D() }).expect("rested");
}

// ---- texts held back ----
#[test]
fn a_second_price_does_not_replace_the_first() {
    for pass in [false, true] {
        let (z, p) = (key(1), pkey(2));
        let who = || if pass { Who::Pass(&p, 0) } else { Who::Key(&z, 0) };
        let mut w = W::new();
        let mut e = w.event(CLOSED, 9);
        let (ana, joao) = (w.ana.clone(), w.joao.clone());
        let b = w.give(&mut e, if pass { pass_owner(&p) } else { key_owner(&z) });
        let low = Sale::fixed(hash(&ana), 100 * CKB as u128);
        let high = Sale::fixed(hash(&ana), 900 * CKB as u128);
        let first = w.list(&b, &low, &who());
        let _second = w.list(&b, &high, &who());
        let fill = w.fill(&b.to(b.owner).at(&low), &low, &joao, 0, 1, None);
        // control: after an unlist at that seq the held text is dead
        let un = w.unlist(&b, &who());
        w.run(&joao, &[un], D()).unwrap();
        refused(w.run(&joao, &[first.clone(), fill.clone()], outs(vec![plain(100 * CKB, &ana)])), 21);
        w.set(b.key(), b.value());
        w.run(&joao, &[first, fill], outs(vec![plain(100 * CKB, &ana)])).expect("bought at the old price");
    }
}
#[test]
fn a_text_for_a_later_seq_is_woken_by_an_unlist() {
    let z = key(1);
    let mut w = W::new();
    let mut e = w.event(CLOSED, 9);
    let joao = w.joao.clone();
    let b = w.give(&mut e, key_owner(&z));
    let ahead = w.transfer(&b.to(b.owner), hash(&joao), &Who::Key(&z, 0));
    refused(w.run(&joao, &[ahead.clone()], D()), 21);
    let un = w.unlist(&b, &Who::Key(&z, 0));
    w.run(&joao, &[un], D()).expect("the owner ends every text of seq 0");
    w.run(&joao, &[ahead], D()).expect("the one signed ahead is alive now");
}
#[test]
fn a_key_owner_cannot_cancel_alone() {
    let z = key(1);
    let mut w = W::new();
    let mut e = w.event(CLOSED, 9);
    let joao = w.joao.clone();
    let b = w.give(&mut e, key_owner(&z));
    let un = w.unlist(&b, &Who::Key(&z, 0));
    refused(w.run(&joao, &[un.clone()], Opt { no_actor: true, ..D() }), 17);
    w.run(&joao, &[un], D()).expect("with someone who pays");
}
#[test]
fn no_verifier_cell_no_key_owner() {
    for pass in [false, true] {
        let (z, p) = (key(1), pkey(2));
        let who = || if pass { Who::Pass(&p, 0) } else { Who::Key(&z, 0) };
        let mut w = W::new();
        let mut e = w.event(CLOSED, 9);
        let joao = w.joao.clone();
        let b = w.give(&mut e, if pass { pass_owner(&p) } else { key_owner(&z) });
        for a in [w.transfer(&b, hash(&joao), &who()), w.unlist(&b, &who()), w.burn(&b, &who()), w.export(&b, [8; 32], &who())] {
            refused(w.run(&joao, &[a], Opt { no_auth: true, ..D() }), 36);
        }
        let a = w.transfer(&b, hash(&joao), &who());
        w.run(&joao, &[a], D()).expect("with the cell");
    }
}
#[test]
fn a_swap_text_ends_with_any_change_of_the_other() {
    let z = key(1);
    for how in 0..8 {
        let mut w = W::new();
        let mut e = w.event(T { flags: 28, ..CLOSED }, 9);
        let (org, ana, joao) = (w.org.clone(), w.ana.clone(), w.joao.clone());
        let mine = w.give(&mut e, key_owner(&z));
        let other = w.give(&mut e, hash(&ana));
        let s = Sale::fixed(hash(&ana), 100 * CKB as u128);
        let (now, act, by) = match how {
            0 => (other.clone(), None, &ana),
            1 => (other.to(hash(&ana)), Some(w.unlist(&other, &Who::Actor)), &ana),
            2 => (other.to(hash(&ana)).at(&s), Some(w.list(&other, &s, &Who::Actor)), &ana),
            3 => (B { content: [77; 32], ..other.to(hash(&ana)) }, Some(w.amend(&other, hash(&ana), [77; 32], &e).0), &org),
            4 => (other.to(hash(&joao)), Some(w.amend(&other, hash(&joao), other.content, &e).0), &org),
            5 => (other.clone(), Some(w.revoke(&other, &e)), &org),
            6 => (other.clone(), Some(w.burn(&other, &Who::Actor)), &ana),
            _ => (other.clone(), Some(w.export(&other, [8; 32], &Who::Actor)), &ana),
        };
        let text = w.swap(&mine, &other, &Who::Key(&z, 0), &Who::Actor);
        if let Some(a) = act { w.run(by, &[a], D()).unwrap(); }
        if how == 0 { w.run(&ana, &[text], D()).expect("control"); continue; }
        refused(w.run(&ana, &[text.clone()], D()), 21);
        if how < 5 {
            // with the new state of `other` in the fields the old signature no longer holds
            let honest = w.swap(&mine, &now, &Who::Key(&z, 0), &Who::Actor);
            let at = 1 + 2 * (mine.head().len() + 32);
            let mut f = honest.f.clone();
            f[at..at + 94].copy_from_slice(&text.f[at..at + 94]);
            let actor = if how == 4 { &joao } else { &ana };
            refused(w.run(actor, &[A { f, ch: honest.ch.clone() }], D()), 37);
            w.run(actor, &[honest], D()).expect("signed for the new state");
        }
    }
}

// ---- supply ----
#[test]
fn one_actor_takes_a_whole_free_supply() {
    let mut w = W::new();
    let joao = w.joao.clone();
    let mut e = w.event(T { flags: 1, ..CLOSED }, 32);
    let mut acts = vec![];
    for i in 0..32 {
        acts.push(w.mint_to(&e, [i as u8 + 1; 32], 0));
        e.issued += 1;
    }
    let c = w.run(&joao, &acts, D()).expect("all 32");
    println!("32 free mints by one actor: {c} cycles");
    let ana = w.ana.clone();
    let a = w.mint(&e, &ana, 0);
    refused(w.run(&ana, &[a], D()), 24);
}
#[test]
fn an_organizer_can_close_an_open_mint() {
    let mut w = W::new();
    let (org, ana) = (w.org.clone(), w.ana.clone());
    let e = w.event(T { flags: 1, ..CLOSED }, 100);
    let a = w.mint(&e, &ana, 0);
    w.run(&ana, &[a], D()).expect("control");
    let e = e.with(1);
    let a = w.export_event(&e, [0x99; 32]); // no such shard
    w.run(&org, &[a], D()).expect("out");
    let a = w.mint(&e, &ana, 0);
    refused(w.run(&ana, &[a], D()), 21);
    let a = w.issue(&e, &[hash(&ana)]);
    refused(w.run(&org, &[a], D()), 21);
}
#[test]
fn prices_ckb_cannot_reach() {
    let (mut w, _, b, ana, joao) = one(CLOSED);
    let s = Sale::fixed(hash(&ana), 1 << 64);
    let a = w.list(&b, &s, &Who::Actor);
    w.run(&ana, &[a], D()).expect("listed at 2^64 shannons");
    let l = b.to(b.owner).at(&s);
    let a = w.fill(&l, &s, &joao, 0, 1, None);
    refused(w.run(&joao, &[a], outs(vec![plain(u64::MAX, &ana)])), 27);
    let a = w.unlist(&l, &Who::Actor);
    w.run(&ana, &[a], D()).expect("the seller can leave");
    let org = w.org.clone();
    let e = w.event(T { flags: 1, price: 1 << 64, ..CLOSED }, 9);
    let a = w.mint(&e, &ana, 1);
    refused(w.run(&ana, &[a], outs(vec![plain(u64::MAX, &org)])), 27);
    let e = w.event(T { flags: 1, price: u64::MAX as u128, ..CLOSED }, 9);
    w.set(badge_key(&e.id, 1), ZERO);
    let a = w.mint(&e, &ana, 1);
    w.run(&ana, &[a], outs(vec![plain(u64::MAX, &org)])).expect("the last price that can");
}

// ---- the witness is not signed ----
#[test]
fn a_relayer_can_pad_the_witness() {
    let (mut w, _, b, ana, joao) = one(CLOSED);
    let a = w.transfer(&b, hash(&joao), &Who::Actor);
    let before = b.value();
    w.run(&ana, &[a.clone()], D()).unwrap();
    let small = last().1;
    w.set(b.key(), before);
    w.run(&ana, &[a.clone()], Opt { junk: 499_000, ..D() }).expect("padded");
    println!("one transfer: {small} bytes, padded {} bytes", last().1);
    w.set(b.key(), before);
    refused(w.run(&ana, &[a], Opt { junk: 500_000, ..D() }), 15);
}
#[test]
fn the_padded_one_has_the_same_hash() {
    let build = |junk: usize| {
        let wa = WitnessArgs::new_builder().output_type(Some(Bytes::from(vec![1u8])).pack()).lock(Some(Bytes::from(vec![0u8; junk])).pack()).build();
        ckb_testtool::ckb_types::core::TransactionBuilder::default().witness(wa.as_bytes().pack()).build()
    };
    assert_eq!(build(0).hash(), build(1000).hash());
    assert_ne!(build(0).witness_hash(), build(1000).witness_hash());
}
#[test]
fn undoing_steps_can_be_added() {
    let mut w = W::new();
    let mut e = w.event(CLOSED, 9);
    let org = w.org.clone();
    let b = w.give(&mut e, hash(&org));
    let t = w.transfer(&b, [9; 32], &Who::Actor);
    let (x, e2) = w.hand_over(&e, e.org, [0x66; 32], 0);
    let (y, _) = w.hand_over(&e2, e.org, ZERO, 0);
    w.set(b.key(), b.to([9; 32]).value());
    let want = w.root();
    w.set(b.key(), b.value());
    w.run(&org, &[x, y, t], D()).expect("same root as the transfer alone");
    assert_eq!(w.root(), want);
}

// ---- who can act ----
#[test]
fn the_payer_cannot_be_another_lock() {
    let (mut w, _, b, ana, joao) = one(CLOSED);
    let a = w.transfer(&b, hash(&joao), &Who::Actor);
    refused(w.run(&ana, &[a.clone()], Opt { second_actor: true, ..D() }), 18);
    w.run(&ana, &[a], D()).expect("alone");
}
#[test]
fn an_open_lock_as_pay_to_is_paid_with_its_own_cell() {
    let (mut w, _, b, _, joao) = one(CLOSED);
    let open = w.maria.clone();
    let s = Sale::fixed(hash(&open), 100 * CKB as u128);
    let b = w.listed(&b, &s);
    let a = w.fill_to(&b, &s, hash(&joao), 0, 1, None);
    w.run(&open, &[a], outs(vec![plain(100_000_000 * CKB, &open)])).expect("taken for nothing, as section 10 says");
}
#[test]
fn given_to_the_guard_is_given_to_nobody() {
    let (mut w, e, b, ana, _) = one(CLOSED);
    let (org, lock) = (w.org.clone(), w.lock.clone());
    let a = w.transfer(&b, hash(&lock), &Who::Actor);
    w.run(&ana, &[a], D()).expect("accepted");
    let (a, _) = w.hand_over(&e, hash(&lock), ZERO, 1);
    w.run(&org, &[a], outs(vec![plain(61 * CKB, &lock)])).expect("an event nobody can ever run");
}

// ---- moving ----
#[test]
fn a_proof_of_the_source_is_good_for_one_root() {
    let mut w = W::new();
    let mut src = Source2::new(&mut w, 0x77);
    let (org, ana, joao, here) = (w.org.clone(), w.ana.clone(), w.joao.clone(), w.me());
    let old = Ev { id: [0xe5; 32], org: hash(&org), issuer: ZERO, from: ZERO, max: 3, issued: 2, meta: [5; 32], t: CLOSED, gone: ZERO };
    let b = B { id: old.id, n: 1, content: [9; 32], seq: 6, owner: hash(&ana), flags: 0, royalty: 0, listing: ZERO };
    src.set(old.key(), old.exported(&here));
    src.set(b.key(), b.exported(&here));
    let e = Ev { id: h(&[b"i", &src.ty, &old.id]), from: src.ty, ..old.clone() };
    w.set(e.key(), e.value());
    let (a, _) = w.import_badge(&e, &b, &src, 0);
    src.set([0xaa; 32], [1; 32]); // a stranger touches the source
    let dep = src.cell(&mut w, None);
    refused(w.run(&joao, &[a], Opt { first_deps: vec![dep.clone()], ..D() }), 49);
    let (a, _) = w.import_badge(&e, &b, &src, 0);
    w.run(&joao, &[a], Opt { first_deps: vec![dep], ..D() }).expect("a later state proves it, with a new proof");
}
#[test]
fn there_and_back_is_another_event_and_old_texts_are_dead() {
    let z = key(1);
    let mut w = W::new();
    let mut far = Source2::new(&mut w, 0x77);
    let (org, joao, here) = (w.org.clone(), w.joao.clone(), w.me());
    let mut e = w.event(T { royalty: 100, ..CLOSED }, 5);
    let b = w.give(&mut e, key_owner(&z));
    let held = w.transfer(&b, hash(&joao), &Who::Key(&z, 0));
    let (x, y) = (w.export_event(&e, far.ty), w.export(&b, far.ty, &Who::Key(&z, 0)));
    w.run(&org, &[x, y], D()).expect("out");
    // in the far shard: as its rules write them
    let fe = Ev { id: h(&[b"i", &here, &e.id]), from: here, ..e.clone() };
    let fb = B { id: fe.id, seq: 0, ..b.clone() };
    far.set(fe.key(), fe.exported(&here));
    far.set(fb.key(), fb.exported(&here));
    let dep = far.cell(&mut w, None);
    let (x, back) = w.import_event(&fe, &far, 0);
    w.run(&org, &[x], Opt { first_deps: vec![dep.clone()], ..D() }).expect("event home");
    let (y, nb) = w.import_badge(&back, &fb, &far, 0);
    w.run(&joao, &[y], Opt { first_deps: vec![dep], ..D() }).expect("badge home");
    assert_ne!(back.id, e.id);
    refused(w.run(&joao, &[held.clone()], D()), 21);
    let good = w.transfer(&nb, hash(&joao), &Who::Key(&z, 0));
    let at = 1 + nb.head().len() + 64;
    let f = [&good.f[..at], &held.f[at..]].concat();
    refused(w.run(&joao, &[A { f, ch: good.ch.clone() }], D()), 37);
    w.run(&joao, &[good], D()).expect("signed anew");
}

// ---- a whole life in one transaction ----
#[test]
fn a_life_in_one_transaction() {
    let mut w = W::new();
    let org = w.org.clone();
    let o = hash(&org);
    let (c, e) = w.create(&org, 3, &T { flags: 1 | 4 | 8 | 16, royalty: 500, price: 70 * CKB as u128, ..CLOSED }, 40, b"{}");
    let mut acts = vec![c, w.issue(&e, &[o, o])];
    let e = e.with(2);
    let b = |n: u32| B { id: e.id, n, content: [n as u8; 32], seq: 0, owner: o, flags: 28, royalty: 500, listing: ZERO };
    acts.push(w.mint(&e, &org, 1));
    let (b1, b2) = (b(1), b(2));
    let e = e.with(3);
    let s = Sale::fixed(o, 1000 * CKB as u128);
    acts.push(w.list(&b1, &s, &Who::Actor));
    let l = b1.to(o).at(&s);
    acts.push(w.fill(&l, &s, &org, 0, 2, Some((&e, 3))));
    let x = l.to(o);
    acts.push(w.swap(&x, &b2, &Who::Actor, &Who::Actor));
    let (x, y) = (x.to(o), b2.to(o));
    let (a, x) = w.amend(&x, o, [0x44; 32], &e);
    acts.push(a);
    acts.push(w.revoke(&y, &e));
    acts.push(w.unlist(&x, &Who::Actor));
    let x = x.to(o);
    let (a, e2) = w.hand_over(&e, o, [5; 32], 0);
    acts.push(a);
    acts.push(w.export_event(&e2, [8; 32]));
    acts.push(w.export(&x, [8; 32], &Who::Actor));
    let pays = vec![plain(70 * CKB, &org), plain(950 * CKB, &org), plain(50 * CKB, &org)];
    println!("12 kinds in one: {} cycles", w.run(&org, &acts, outs(pays)).expect("a whole life"));
}

// ---- limits ----
#[test]
fn the_largest_honest_transaction() {
    let mut w = W::new();
    let org = w.org.clone();
    let data = vec![0x41u8; 65536];
    let acts: Vec<A> = (0..7).map(|i| w.create(&org, i, &CLOSED, 9, &data).0).collect();
    let used: usize = acts.iter().map(|a| a.f.len()).sum();
    let probe = w.create(&org, 9, &CLOSED, 9, &[1]).0;
    let keys: Vec<W32> = acts.iter().chain([&probe]).map(|a| a.ch[0].0).collect();
    let pl = proof_of(&w.smt, &keys).len();
    // WitnessArgs with one field: 16 bytes of header and 4 of length
    let left = 500_000 - 20 - 2 - used - pl - (probe.f.len() - 1);
    for (extra, code) in [(1usize, 15), (0, 0)] {
        let mut all = acts.clone();
        all.push(w.create(&org, 9, &CLOSED, 9, &vec![1u8; left + extra]).0);
        let r = w.run(&org, &all, D());
        println!("eight events, tx {} bytes: {:?}", last().1, r);
        if code == 0 { r.expect("500000 bytes exactly"); } else { refused(r, code); }
    }
}
#[test]
fn many_issues_with_committed_contents() {
    // 12 hashes each, up to the witness's limit: the memory of both scripts
    let mut w = W::new();
    let org = w.org.clone();
    let max = 4096u32;
    let mut lv: Vec<W32> = (1..=max).map(|n| h(&[&[0], &n.to_le_bytes(), &[n as u8; 32]])).collect();
    let mut all = vec![lv.clone()];
    while lv.len() > 1 {
        lv = lv.chunks(2).map(|c| h(&[&[1], &c[0], &c[1]])).collect();
        all.push(lv.clone());
    }
    let mut e = w.event(T { dna: lv[0], ..CLOSED }, max);
    for groups in [4usize, 24, 27, 28, 30] {
        let start = e.clone();
        let mut acts = vec![];
        for _ in 0..groups {
            let plainly = w.issue(&e, &[[3; 32]; 32]);
            let mut f = [&[2u8][..], &e.id, &e.fields(), &32u16.to_le_bytes()].concat();
            for k in 0..32u32 {
                let n = e.issued + 1 + k;
                f.extend([&[3u8; 32][..], &[n as u8; 32], &[12]].concat());
                let mut p = n as usize - 1;
                for l in &all[..12] {
                    f.extend(l[p ^ 1]);
                    p >>= 1;
                }
            }
            acts.push(A { f, ch: plainly.ch });
            e.issued += 32;
        }
        // the limit is on the witness: 16 bytes of header, 4 of length, 2 of count, the actions, the proof
        let mut keys: Vec<W32> = vec![];
        for (k, ..) in acts.iter().flat_map(|a| &a.ch) {
            if !keys.contains(k) { keys.push(*k); }
        }
        let witness = 22 + acts.iter().map(|a| a.f.len()).sum::<usize>() + proof_of(&w.smt, &keys).len();
        let r = w.run(&org, &acts, D());
        println!("{groups} issues of 32: witness {witness}, tx {} bytes, {:?}", last().1, r);
        if witness <= 500_000 { r.expect("fits the witness"); } else { refused(r, 15); e = start; }
    }
}
/// A measure, for section 11: LEAVES=65536 cargo test --release --test promises cycles -- --ignored --nocapture
#[test]
#[ignore]
fn cycles_in_a_big_tree() {
    let mut w = W::new();
    let (org, joao) = (w.org.clone(), w.joao.clone());
    let n: u32 = std::env::var("LEAVES").ok().and_then(|x| x.parse().ok()).unwrap_or(1 << 14);
    let fillers: Vec<(sparse_merkle_tree::H256, sparse_merkle_tree::H256)> = (0..n).map(|i| (h(&[b"fill", &i.to_le_bytes()]).into(), [1u8; 32].into())).collect();
    w.smt.update_all(fillers).unwrap();
    let me = hash(&org);
    let mut e = w.event(T { royalty: 500, ..CLOSED }, 1_000);
    let ps: Vec<_> = (0..5).map(|i| pkey(i + 1)).collect();
    let mut now: Vec<B> = (0..64).map(|_| w.give(&mut e, me)).collect();
    let r = |w: &mut W, name: &str, by: &Script, acts: Vec<A>, o: Opt| {
        let c = w.run(by, &acts, o).unwrap_or_else(|e| panic!("{name}: {e}"));
        println!("{name}: {:.1}M cycles, {} bytes", c as f64 / 1e6, last().1);
    };
    let a = vec![w.transfer(&now[0], me, &Who::Actor)];
    r(&mut w, "transfer", &org, a, D());
    now[0] = now[0].to(me);
    let a: Vec<A> = now[..32].iter().map(|b| w.transfer(b, me, &Who::Actor)).collect();
    r(&mut w, "32 transfers", &org, a, D());
    for b in now[..32].iter_mut() { *b = b.to(me); }
    let a: Vec<A> = (0..32).map(|i| w.swap(&now[i], &now[i + 32], &Who::Actor, &Who::Actor)).collect();
    r(&mut w, "32 swaps", &org, a, D());
    for b in now.iter_mut() { *b = b.to(me); }
    let s = Sale::fixed(me, 1000 * CKB as u128);
    let l: Vec<B> = now[..32].iter().map(|b| w.listed(b, &s)).collect();
    let a: Vec<A> = l.iter().enumerate().map(|(i, b)| w.fill(b, &s, &joao, 0, 1 + 2 * i as u32, Some((&e, 2 + 2 * i as u32)))).collect();
    let o = outs((0..32).flat_map(|_| [plain(950 * CKB, &org), plain(50 * CKB, &org)]).collect());
    r(&mut w, "32 sales with a royalty", &joao, a, o);
    let a = vec![w.issue(&e, &[me; 32])];
    r(&mut w, "issue of 32", &org, a, D());
    e.issued += 32;
    let kb: Vec<B> = ps.iter().map(|p| w.give(&mut e, pass_owner(p))).collect();
    for k in [1usize, 4, 5] {
        let a: Vec<A> = kb[..k].iter().zip(&ps).map(|(b, p)| w.transfer(b, me, &Who::Pass(p, 0))).collect();
        r(&mut w, &format!("{k} passkey transfers"), &org, a, D());
        for b in &kb[..k] { w.set(b.key(), b.value()); }
    }
}

// ---- codes ----
#[test]
fn code_of_an_event_cut_in_its_data() {
    let mut w = W::new();
    let org = w.org.clone();
    let (a, _) = w.create(&org, 9, &CLOSED, 3, &[7; 100]);
    for cut in [1usize, 50, 100, 190] {
        let payload = [&[1u8, 0][..], &a.f[..a.f.len() - cut]].concat();
        println!("event cut by {cut}: {}", w.run(&org, &[a.clone()], Opt { payload: Some(payload), ..D() }).unwrap_err());
    }
    w.run(&org, &[a], D()).expect("control");
}
#[test]
fn code_of_a_wrong_plen() {
    let mut w = W::new();
    let org = w.org.clone();
    let e = w.event(CLOSED, 9);
    let a = w.issue(&e, &[[3; 32]]);
    let mut f = a.f.clone();
    *f.last_mut().unwrap() = 255;
    println!("plen 255: {}", w.run(&org, &[A { f, ch: a.ch.clone() }], D()).unwrap_err());
    w.run(&org, &[a], D()).expect("control");
}

// ---- more ----
#[test]
fn a_burst_makes_the_next_person_wait_or_pay() {
    let (mut w, _, b, ana, _) = one(CLOSED);
    let (mut b, mut paid) = (b, 0u64);
    for heat in 0u8..32 {
        let toll = if heat + 1 > 16 { 100_000u64 << (heat + 1 - 16) } else { 0 };
        let a = w.transfer(&b, hash(&ana), &Who::Actor);
        w.run(&ana, &[a], Opt { heat, cap: Some(CAP + toll), ..D() }).expect("a burst in one block");
        b = b.to(hash(&ana));
        paid += toll;
    }
    println!("32 updates without rest cost {} CKB of toll", paid as f64 / 1e8);
    let a = w.transfer(&b, hash(&ana), &Who::Actor);
    for (rest, toll) in [(1u64, 100_000u64 << 15), (7, 100_000 << 3), (8, 100_000 << 1), (9, 0)] {
        let next = 32 - 2 * rest as i64 + 1;
        let due = if next > 16 { 100_000u64 << (next - 16) } else { 0 };
        assert_eq!(toll, due, "rest {rest}");
        let snap = b.value();
        if toll > 0 { refused(w.run(&ana, &[a.clone()], Opt { heat: 32, since: REST | rest, cap: Some(CAP + toll - 1), ..D() }), 41); }
        w.run(&ana, &[a.clone()], Opt { heat: 32, since: REST | rest, cap: Some(CAP + toll), ..D() }).expect("paid");
        w.set(b.key(), snap);
        println!("after {rest} blocks of rest the next one pays {} CKB", toll as f64 / 1e8);
    }
}
#[test]
fn a_held_auction_opens_at_its_floor() {
    // a falling price, with a time limit equal to its start. Whoever carries the text waits until the
    // price has fallen, and lists and buys at the lowest price in one transaction
    for pass in [false, true] {
        let (z, p) = (key(1), pkey(2));
        let (t0, t1) = (1_000_000u64, 1_086_400u64);
        let who = || if pass { Who::Pass(&p, t0) } else { Who::Key(&z, t0) };
        let mut w = W::new();
        let mut e = w.event(CLOSED, 9);
        let (ana, joao) = (w.ana.clone(), w.joao.clone());
        let b = w.give(&mut e, if pass { pass_owner(&p) } else { key_owner(&z) });
        let s = Sale { start: 10_000 * CKB as u128, end: 100 * CKB as u128, t0, t1, ..Sale::fixed(hash(&ana), 1) };
        let acts = [w.list(&b, &s, &who()), w.fill(&b.to(b.owner).at(&s), &s, &joao, 0, 1, None)];
        let o = |born| Opt { headers: vec![t1 + 500], born: Some(born), ..outs(vec![plain(100 * CKB, &ana)]) };
        // control: had the shard moved at or after the limit, the text is dead
        refused(w.run(&joao, &acts, o(t0)), 44);
        w.run(&joao, &acts, o(t0 - 1)).expect("bought at the floor, after the limit the owner signed");
    }
}
#[test]
fn the_bytes_of_a_zero_sibling() {
    // SPEC.md section 3 writes the operand of 0x51 as `base node | zero bits | count`
    let mut t = Smt::default();
    for i in 0..40u8 { t.update(h(&[&[i]]).into(), h(&[&[i, 1]]).into()).unwrap(); }
    let (mut first, mut as_spec, mut all) = (0, 0, 0);
    for i in 0..40u8 {
        let p = proof_of(&t, &[h(&[&[i]])]);
        let mut height = 0usize;
        for (at, op, _) in ops(&p) {
            match op {
                0x4c => height = 0,
                0x4f => height += if p[at + 1] == 0 { 256 } else { p[at + 1] as usize },
                0x51 => {
                    let q = &p[at + 1..at + 66];
                    let fits = |count: usize, bits: &[u8]| count >= 1 && count <= height && (0..256).all(|i| bits[i / 8] >> (i % 8) & 1 == 0 || (i < height && i >= height - count));
                    all += 1;
                    first += fits(q[0] as usize, &q[33..]) as u32;
                    as_spec += fits(q[64] as usize, &q[32..64]) as u32;
                    height += 1;
                }
                _ => height += 1,
            }
        }
    }
    println!("{all} zero siblings of honest proofs: count | base | bits fits {first}, base | bits | count fits {as_spec}");
    assert!(all > 0 && first == all && as_spec < all);
}
#[test]
fn a_witness_with_a_fourth_field() {
    let (mut w, _, b, ana, joao) = one(CLOSED);
    let a = w.transfer(&b, hash(&joao), &Who::Actor);
    let proof = proof_of(&w.smt, &[b.key()]);
    let body = [&[1u8, 0][..], &a.f, &proof].concat();
    let table = |extra: bool| {
        let f = [&(body.len() as u32).to_le_bytes()[..], &body].concat();
        let n = if extra { 4 } else { 3 };
        let head = 4 + 4 * n;
        let mut v = ((head + f.len()) as u32).to_le_bytes().to_vec();
        v.extend((head as u32).to_le_bytes());
        v.extend((head as u32).to_le_bytes());
        v.extend((head as u32).to_le_bytes());
        if extra { v.extend(((head + f.len()) as u32).to_le_bytes()); }
        v.extend(f);
        v
    };
    use ckb_testtool::ckb_types::molecule::prelude::Entity;
    assert!(WitnessArgs::from_slice(&table(false)).is_ok());
    assert!(WitnessArgs::from_slice(&table(true)).is_err());
    assert!(WitnessArgs::from_compatible_slice(&table(true)).is_ok());
    RAW.with(|r| *r.borrow_mut() = Some(table(true)));
    let r = w.run(&ana, &[a.clone()], D());
    RAW.with(|r| *r.borrow_mut() = Some(table(false)));
    let ok = w.run(&ana, &[a], D());
    RAW.with(|r| *r.borrow_mut() = None);
    refused(r, 15);
    ok.expect("three fields");
}
#[test]
fn an_issuer_that_is_a_key_never_issues_and_can_be_replaced() {
    let z = key(1);
    let mut w = W::new();
    let (org, ana) = (w.org.clone(), w.ana.clone());
    let (a, e) = w.create2(&org, key_owner(&z), 4, &CLOSED, 9, b"{}");
    w.run(&org, &[a], D()).expect("accepted");
    let a = w.issue(&e, &[hash(&ana)]);
    refused(w.run(&ana, &[a], D()), 58);
    let (a, e) = w.hand_over(&e, e.org, hash(&ana), 0);
    w.run(&org, &[a], D()).expect("another issuer");
    let a = w.issue(&e, &[hash(&ana)]);
    w.run(&ana, &[a], D()).expect("issues");
}
#[test]
fn an_issuer_can_use_up_the_whole_cap() {
    let mut w = W::new();
    let (org, ana) = (w.org.clone(), w.ana.clone());
    let (a, e) = w.create2(&org, hash(&ana), 4, &CLOSED, 32, b"{}");
    w.run(&org, &[a], D()).unwrap();
    let a = w.issue(&e, &[[9; 32]; 32]);
    w.run(&ana, &[a], D()).expect("all, as section 10 says");
    let e = e.with(32);
    let (a, e) = w.hand_over(&e, e.org, ZERO, 0);
    w.run(&org, &[a], D()).expect("too late");
    let a = w.issue(&e, &[hash(&ana)]);
    refused(w.run(&org, &[a], D()), 24);
}
#[test]
fn a_sale_beside_the_royalty() {
    // the seller's own currency: a cell of a script that anyone can fill with any number
    let mut w = W::new();
    let mut e = w.event(T { royalty: 5000, ..CLOSED }, 9);
    let (org, ana, joao) = (w.org.clone(), w.ana.clone(), w.joao.clone());
    let b = w.give(&mut e, hash(&ana));
    let play = w.token(0x42);
    let s = Sale { currency: hash(&play), ..Sale::fixed(hash(&ana), 2) };
    let b = w.listed(&b, &s);
    let coin = |to: &Script, n: u128| (CellOutput::new_builder().capacity((150 * CKB).pack()).lock(to.clone()).type_(Some(play.clone()).pack()).build(), Bytes::from(n.to_le_bytes().to_vec()));
    let a = w.fill(&b, &s, &joao, 0, 1, Some((&e, 2)));
    w.run(&joao, &[a], outs(vec![coin(&ana, 1), coin(&org, 1)])).expect("the organizer gets play money, as section 10 says");
}
