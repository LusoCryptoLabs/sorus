//! The shard in CKB-VM (SPEC.md). Every refusal breaks one thing and names its code.
//! SHARD_GUARD=none or SHARD_TYPE=none judges the other script alone.
mod common;
use ckb_testtool::ckb_types::{bytes::Bytes, packed::*, prelude::*};
use common::*;

const D: fn() -> Opt = Opt::default;
fn coin(cap: u64, lock: &Script, token: &Script, amount: u128) -> (CellOutput, Bytes) {
    (CellOutput::new_builder().capacity(cap.pack()).lock(lock.clone()).type_(Some(token.clone()).pack()).build(), Bytes::from(amount.to_le_bytes().to_vec()))
}
/// A world with one event and badge 1 owned by ana.
fn one(t: T) -> (W, Ev, B, Script, Script) {
    let mut w = W::new();
    let mut e = w.event(t, 100);
    let ana = w.ana.clone();
    let b = w.give(&mut e, hash(&ana));
    let joao = w.joao.clone();
    (w, e, b, ana, joao)
}

// ---- events ----
#[test]
fn create_then_issue_then_transfer() {
    let mut w = W::new();
    let (org, ana, joao) = (w.org.clone(), w.ana.clone(), w.joao.clone());
    let (a, mut e) = w.create(&org, 9, &T { royalty: 250, ..CLOSED }, 3, b"{\"name\":\"x\"}");
    w.run(&org, &[a], D()).expect("create");
    let a = w.issue(&e, &[hash(&ana), hash(&joao)]);
    w.run(&org, &[a], D()).expect("issue");
    e.issued = 2;
    let b = B { id: e.id, n: 1, content: [1; 32], seq: 0, owner: hash(&ana), flags: 0, royalty: 250, listing: ZERO };
    let a = w.transfer(&b, hash(&joao), &Who::Actor);
    println!("transfer: {} cycles", w.run(&ana, &[a], D()).expect("transfer"));
    let a = w.issue(&e, &[hash(&ana), hash(&joao)]);
    refused(w.run(&org, &[a], D()), 24);
}
#[test]
fn nobody_can_take_the_id_of_anothers_event() {
    let mut w = W::new();
    let (org, ana) = (w.org.clone(), w.ana.clone());
    let (mine, e) = w.create(&org, 9, &CLOSED, 3, b"{}");
    let (hers, e2) = w.create(&ana, 9, &CLOSED, 3, b"{}");
    assert_ne!(e.id, e2.id);
    // ana sends her bytes but claims the change on the organizer's id
    let forged = A { f: hers.f.clone(), ch: vec![(e.key(), e2.value())] };
    assert!(w.run(&ana, &[forged], D()).is_err());
    w.run(&ana, &[hers], D()).expect("her own");
    w.run(&org, &[mine], D()).expect("his own, with the same salt");
}
#[test]
fn terms_out_of_shape_rejected() {
    for t in [
        T { flags: 32, ..CLOSED }, T { dna: [1; 32], ..MUTABLE }, T { flags: 0x80, ..CLOSED }, T { royalty: 5001, ..CLOSED }, T { royalty: 1, ..BOUND },
        T { price: 1, ..CLOSED }, T { currency: [1; 32], ..CLOSED }, T { flags: 1, currency: [1; 32], ..CLOSED }, T { flags: 1, price: LIMIT, ..CLOSED },
    ] {
        let mut w = W::new();
        let org = w.org.clone();
        let (a, _) = w.create(&org, 1, &t, 3, b"{}");
        refused(w.run(&org, &[a], D()), 32);
    }
    let mut w = W::new();
    let org = w.org.clone();
    let (a, _) = w.create(&org, 1, &T { flags: 1, royalty: 5000, price: LIMIT - 1, currency: [1; 32], dna: [2; 32] }, u32::MAX, &[7; 65536]);
    w.run(&org, &[a], D()).expect("the largest terms");
}
#[test]
fn issue_by_another_or_over_the_cap_or_to_nobody_rejected() {
    let mut w = W::new();
    let (org, ana) = (w.org.clone(), w.ana.clone());
    let e = w.event(CLOSED, 2);
    let a = w.issue(&e, &[hash(&ana)]);
    refused(w.run(&ana, &[a], D()), 58);
    let a = w.issue(&e, &[hash(&ana); 3]);
    refused(w.run(&org, &[a], D()), 24);
    let a = w.issue(&e, &[ZERO]);
    refused(w.run(&org, &[a], D()), 26);
    let a = w.issue(&e, &[]);
    refused(w.run(&org, &[a], D()), 25);
}

// ---- badges that cannot change hands ----
#[test]
fn a_bound_badge_cannot_change_hands_in_any_way() {
    let (z, p) = (key(1), pkey(2));
    for owner in 0..3 {
        let mut w = W::new();
        let mut e = w.event(BOUND, 9);
        let (ana, joao) = (w.ana.clone(), w.joao.clone());
        let o = [hash(&ana), key_owner(&z), pass_owner(&p)][owner];
        let who = || [Who::Actor, Who::Key(&z, 0), Who::Pass(&p, 0)].into_iter().nth(owner).unwrap();
        let b = w.give(&mut e, o);
        assert_eq!(b.flags, 2);
        let s = Sale::fixed(hash(&ana), 100 * CKB as u128);
        for a in [w.transfer(&b, hash(&joao), &who()), w.list(&b, &s, &who())] {
            refused(w.run(&ana, &[a], D()), 45);
        }
        // even with a listing that somehow exists
        let b = w.listed(&b, &s);
        let a = w.fill(&b, &s, &joao, 0, 1, None);
        refused(w.run(&joao, &[a], outs(vec![plain(100 * CKB, &ana)])), 45);
        // what stays possible
        let a = w.unlist(&b, &who());
        w.run(&ana, &[a], D()).expect("unlist");
        let a = w.burn(&b.to(o), &who());
        w.run(&ana, &[a], D()).expect("burn");
    }
}
#[test]
fn a_bound_badge_cannot_be_swapped_on_either_side() {
    for bound_first in [true, false] {
        let mut w = W::new();
        let (ana, z) = (w.ana.clone(), key(1));
        let mut e = w.event(CLOSED, 9);
        let mut x = w.give(&mut e, hash(&ana));
        let mut y = w.give(&mut e, key_owner(&z));
        let v = if bound_first { &mut x } else { &mut y };
        v.flags = 2;
        let (k, val) = (v.key(), v.value());
        w.set(k, val);
        let a = w.swap(&x, &y, &Who::Actor, &Who::Key(&z, 0));
        refused(w.run(&ana, &[a], D()), 45);
    }
}
#[test]
fn saying_a_bound_badge_is_free_does_not_match_the_tree() {
    let (mut w, _, b, ana, joao) = one(BOUND);
    let lie = B { flags: 0, ..b };
    let a = w.transfer(&lie, hash(&joao), &Who::Actor);
    refused(w.run(&ana, &[a], D()), 21);
}
#[test]
fn rules_out_of_shape_in_an_action_rejected() {
    let (mut w, _, b, ana, joao) = one(CLOSED);
    for bad in [B { flags: 1, ..b.clone() }, B { flags: 32, ..b.clone() }, B { flags: 0x82, ..b.clone() }, B { royalty: 5001, ..b.clone() }, B { flags: 2, royalty: 1, ..b.clone() }] {
        w.set(b.key(), bad.value()); // the tree agrees: only the shape is wrong
        let a = w.burn(&bad, &Who::Actor);
        refused(w.run(&ana, &[a], D()), 32);
        let a = w.transfer(&bad, hash(&joao), &Who::Actor);
        assert!(w.run(&ana, &[a], D()).is_err());
    }
}

// ---- time limit in signed texts ----
#[test]
fn a_signed_text_stops_at_its_time() {
    let (z, p) = (key(1), pkey(2));
    for pass in [false, true] {
        let who = |until| if pass { Who::Pass(&p, until) } else { Who::Key(&z, until) };
        for (until, born, want) in [(1000, Some(999), 0), (1000, Some(1000), 44), (1000, Some(5000), 44), (0, None, 0), (0, Some(9_000_000_000), 0), (1000, None, 48), (u64::MAX, Some(5), 0)] {
            let mut w = W::new();
            let mut e = w.event(CLOSED, 9);
            let (ana, joao) = (w.ana.clone(), w.joao.clone());
            let b = w.give(&mut e, if pass { pass_owner(&p) } else { key_owner(&z) });
            let a = w.transfer(&b, hash(&joao), &who(until));
            let r = w.run(&ana, &[a], Opt { born, ..D() });
            if want == 0 { r.map(|c| println!("signed transfer, passkey {pass}: {c} cycles")).unwrap_or_else(|e| panic!("until {until} born {born:?}: {e}")) } else { refused(r, want) }
        }
    }
}
#[test]
fn an_unrelated_header_does_not_answer_for_the_shards_block() {
    // the relayer has only an old header at hand, not that of the shard's block
    let (mut w, z) = (W::new(), key(1));
    let mut e = w.event(CLOSED, 9);
    let ana = w.ana.clone();
    let b = w.give(&mut e, key_owner(&z));
    let a = w.transfer(&b, hash(&ana), &Who::Key(&z, 1000));
    refused(w.run(&ana, &[a], Opt { headers: vec![5], ..D() }), 48);
}
#[test]
fn the_relayer_cannot_move_the_time_limit() {
    let (z, p) = (key(1), pkey(2));
    for pass in [false, true] {
        let mut w = W::new();
        let mut e = w.event(CLOSED, 9);
        let ana = w.ana.clone();
        let b = w.give(&mut e, if pass { pass_owner(&p) } else { key_owner(&z) });
        let mut a = w.transfer(&b, hash(&ana), &if pass { Who::Pass(&p, 1000) } else { Who::Key(&z, 1000) });
        let at = 1 + b.head().len() + 64 + 1;
        assert_eq!(a.f[at..at + 8], 1000u64.to_le_bytes());
        a.f[at..at + 8].copy_from_slice(&0u64.to_le_bytes());
        refused(w.run(&ana, &[a], Opt { born: Some(2000), ..D() }), if pass { 43 } else { 37 });
    }
}

// ---- sales ----
#[test]
fn a_fixed_sale_in_ckb() {
    let (mut w, _, b, ana, joao) = one(CLOSED);
    let maria = w.maria.clone();
    let s = Sale::fixed(hash(&maria), 100 * CKB as u128);
    let a = w.list(&b, &s, &Who::Actor);
    w.run(&ana, &[a], D()).expect("list");
    let b = b.to(b.owner);
    let short = outs(vec![plain(100 * CKB - 1, &maria)]);
    let a = w.fill(&b, &s, &joao, 0, 1, None);
    refused(w.run(&joao, &[a.clone()], short), 27);
    refused(w.run(&joao, &[a.clone()], outs(vec![plain(100 * CKB, &ana)])), 27);
    let data = (plain(100 * CKB, &maria).0, Bytes::from(vec![1]));
    refused(w.run(&joao, &[a.clone()], outs(vec![data])), 27);
    let tok = w.token(1);
    refused(w.run(&joao, &[a.clone()], outs(vec![coin(500 * CKB, &maria, &tok, u128::MAX)])), 27);
    // a cell with a type and no data: CKB the seller may never get out
    let typed = (CellOutput::new_builder().capacity((500 * CKB).pack()).lock(maria.clone()).type_(Some(tok).pack()).build(), Bytes::new());
    refused(w.run(&joao, &[a.clone()], outs(vec![typed])), 27);
    refused(w.run(&joao, &[a.clone()], D()), 27);
    println!("fill: {} cycles", w.run(&joao, &[a], outs(vec![plain(100 * CKB, &maria)])).expect("fill"));
    assert_eq!(w.get(&b.key()), b.to(hash(&joao)).value());
}
#[test]
fn a_sale_in_a_token() {
    let (mut w, _, b, ana, joao) = one(CLOSED);
    let (tok, other) = (w.token(1), w.token(2));
    let s = Sale { currency: hash(&tok), ..Sale::fixed(hash(&ana), 5_000_000) };
    let b = w.listed(&b, &s);
    let a = w.fill(&b, &s, &joao, 0, 1, None);
    let exact = coin(150 * CKB, &ana, &tok, 5_000_000);
    let mut long = exact.clone();
    long.1 = [&5_000_000u128.to_le_bytes()[..], &[0]].concat().into();
    let mut cut = exact.clone();
    cut.1 = Bytes::from(5_000_000u128.to_le_bytes()[..8].to_vec());
    for bad in [coin(150 * CKB, &ana, &tok, 4_999_999), coin(150 * CKB, &ana, &other, 5_000_000), coin(150 * CKB, &joao, &tok, 5_000_000), plain(100_000 * CKB, &ana), long, cut] {
        refused(w.run(&joao, &[a.clone()], outs(vec![bad])), 27);
    }
    w.run(&joao, &[a], outs(vec![exact])).expect("paid in the token");
}
#[test]
fn one_payment_does_not_buy_two_badges() {
    let mut w = W::new();
    let mut e = w.event(CLOSED, 9);
    let (ana, joao) = (w.ana.clone(), w.joao.clone());
    let (x, y) = (w.give(&mut e, hash(&ana)), w.give(&mut e, hash(&ana)));
    let s = Sale::fixed(hash(&ana), 100 * CKB as u128);
    let x = w.listed(&x, &s);
    let y = w.listed(&y, &s);
    let two = |w: &W, i, j| [w.fill(&x, &s, &joao, 0, i, None), w.fill(&y, &s, &joao, 0, j, None)];
    let pay = plain(100 * CKB, &ana);
    let a = two(&w, 1, 1);
    refused(w.run(&joao, &a, outs(vec![pay.clone()])), 27);
    let a = two(&w, 2, 1);
    refused(w.run(&joao, &a, outs(vec![pay.clone(), pay.clone()])), 27);
    let a = two(&w, 1, 2);
    w.run(&joao, &a, outs(vec![pay.clone(), pay])).expect("two payments");
}
#[test]
fn a_sale_to_one_buyer() {
    let (mut w, _, b, ana, joao) = one(CLOSED);
    let maria = w.maria.clone();
    let s = Sale { only: hash(&joao), ..Sale::fixed(hash(&ana), 100 * CKB as u128) };
    let b = w.listed(&b, &s);
    let pay = || outs(vec![plain(100 * CKB, &ana)]);
    let a = w.fill(&b, &s, &maria, 0, 1, None);
    refused(w.run(&maria, &[a], pay()), 47);
    let open = Sale { only: ZERO, ..s.clone() };
    let a = w.fill(&b, &open, &maria, 0, 1, None);
    refused(w.run(&maria, &[a], pay()), 21);
    let a = w.fill(&b, &s, &joao, 0, 1, None);
    w.run(&joao, &[a], pay()).expect("the buyer named");
}
#[test]
fn a_sale_out_of_shape_rejected() {
    let (mut w, _, b, ana, joao) = one(CLOSED);
    let ok = Sale::fixed(hash(&ana), 100);
    let fall = Sale { start: 100, end: 10, t0: 5, t1: 9, ..ok.clone() };
    for s in [
        Sale { pay_to: ZERO, ..ok.clone() }, Sale { start: 0, end: 0, ..ok.clone() }, Sale { end: 0, t1: 9, ..ok.clone() }, Sale { start: LIMIT, end: LIMIT, ..ok.clone() },
        Sale { start: 9, end: 10, t1: 9, ..ok.clone() }, Sale { t1: 1, ..ok.clone() }, Sale { t0: 1, t1: 1, ..ok.clone() }, Sale { t0: 9, ..fall.clone() }, Sale { t0: 10, ..fall.clone() },
        Sale { t0: 0, t1: 1 << 32, ..fall.clone() }, Sale { start: LIMIT, ..fall.clone() },
    ] {
        let a = w.list(&b, &s, &Who::Actor);
        refused(w.run(&ana, &[a], D()), 46);
        let listed = w.listed(&b, &s);
        let a = w.fill(&listed, &s, &joao, 0, 1, None);
        refused(w.run(&joao, &[a], Opt { headers: vec![7], ..outs(vec![plain(100 * CKB, &ana)]) }), 46);
        w.set(b.key(), b.value());
    }
    let mut b = b;
    for s in [Sale { start: LIMIT - 1, end: 1, t0: 0, t1: (1 << 32) - 1, ..ok.clone() }, Sale { start: LIMIT - 1, end: LIMIT - 1, ..ok }] {
        let a = w.list(&b, &s, &Who::Actor);
        w.run(&ana, &[a], D()).expect("the largest sale");
        b = b.to(b.owner).at(&s);
    }
}
/// The price of section 5, action 6, with no concern for overflow.
fn price(s: &Sale, t: u64) -> u128 {
    if t <= s.t0 {
        return s.start;
    }
    if t >= s.t1 {
        return s.end;
    }
    let (num, den) = ((s.start - s.end) * (t - s.t0) as u128, (s.t1 - s.t0) as u128);
    s.start - num / den
}
#[test]
fn a_price_that_falls_with_time() {
    let mut w = W::new();
    let mut e = w.event(CLOSED, 99);
    let (ana, joao) = (w.ana.clone(), w.joao.clone());
    let tok = w.token(1);
    let small = Sale { currency: hash(&tok), start: 1000, end: 333, t0: 100, t1: 107, ..Sale::fixed(hash(&ana), 1) };
    let large = Sale { start: LIMIT - 1, end: 1, t0: 1_700_000_000, t1: 1_700_000_000 + (1 << 32) - 1, ..small.clone() };
    for (s, times) in [(small, vec![0, 99, 100, 101, 103, 106, 107, 108, 9_999_999]), (large.clone(), vec![large.t0 + 1, large.t0 + (1 << 31), large.t1 - 1, large.t1])] {
        for t in times {
            let b = w.give(&mut e, hash(&ana));
            let b = w.listed(&b, &s);
            let p = price(&s, t);
            let a = w.fill(&b, &s, &joao, 0, 1, None);
            let o = |amount| Opt { headers: vec![t], ..outs(vec![coin(150 * CKB, &ana, &tok, amount)]) };
            refused(w.run(&joao, &[a.clone()], o(p - 1)), 27);
            w.run(&joao, &[a], o(p)).unwrap_or_else(|x| panic!("price {p} at {t}: {x}"));
        }
    }
}
#[test]
fn a_falling_price_needs_a_header_and_an_older_one_costs_more() {
    let (mut w, _, b, ana, joao) = one(CLOSED);
    let s = Sale { start: 200 * CKB as u128, end: 100 * CKB as u128, t0: 1000, t1: 2000, ..Sale::fixed(hash(&ana), 1) };
    let b = w.listed(&b, &s);
    let pay = |c| outs(vec![plain(c * CKB, &ana)]);
    let a = w.fill(&b, &s, &joao, 0, 1, None);
    refused(w.run(&joao, &[a.clone()], pay(200)), 48);
    let far = w.fill(&b, &s, &joao, u32::MAX, 1, None);
    refused(w.run(&joao, &[far], Opt { headers: vec![1500], ..pay(200) }), 48);
    refused(w.run(&joao, &[a.clone()], Opt { headers: vec![1500, 2000], ..pay(100) }), 27);
    let second = w.fill(&b, &s, &joao, 1, 1, None);
    w.run(&joao, &[second], Opt { headers: vec![1500, 2000], ..pay(100) }).expect("the later header");
}

// ---- royalties ----
#[test]
fn a_royalty_goes_to_the_organizer() {
    let (mut w, e, b, ana, joao) = one(T { royalty: 1000, ..CLOSED });
    let (org, maria) = (w.org.clone(), w.maria.clone());
    let s = Sale::fixed(hash(&ana), 1000 * CKB as u128);
    let b = w.listed(&b, &s);
    let a = w.fill(&b, &s, &joao, 0, 1, Some((&e, 2)));
    let o = |x, y, to: &Script| outs(vec![plain(x * CKB, &ana), plain(y * CKB, to)]);
    refused(w.run(&joao, &[a.clone()], o(899, 101, &org)), 27);
    refused(w.run(&joao, &[a.clone()], o(900, 99, &org)), 27);
    refused(w.run(&joao, &[a.clone()], o(900, 100, &maria)), 27);
    // the organizer named is not the one in the event's entry
    let lie = Ev { org: hash(&maria), ..e.clone() };
    let bad = w.fill(&b, &s, &joao, 0, 1, Some((&lie, 2)));
    refused(w.run(&joao, &[bad], o(900, 100, &maria)), 21);
    // the event of another collection, with another royalty
    let lie = Ev { t: T { royalty: 1, ..e.t.clone() }, ..e.clone() };
    let bad = w.fill(&b, &s, &joao, 0, 1, Some((&lie, 2)));
    refused(w.run(&joao, &[bad], o(1000, 1000, &org)), 32);
    println!("fill with royalty: {} cycles", w.run(&joao, &[a], o(900, 100, &org)).expect("both paid"));
}
#[test]
fn an_organizer_who_sells_is_paid_twice_in_two_outputs() {
    let mut w = W::new();
    let mut e = w.event(T { royalty: 5000, ..CLOSED }, 9);
    let (org, joao) = (w.org.clone(), w.joao.clone());
    let b = w.give(&mut e, hash(&org));
    let s = Sale::fixed(hash(&org), 200 * CKB as u128);
    let b = w.listed(&b, &s);
    let one = w.fill(&b, &s, &joao, 0, 1, Some((&e, 1)));
    refused(w.run(&joao, &[one], outs(vec![plain(200 * CKB, &org)])), 27);
    let two = w.fill(&b, &s, &joao, 0, 1, Some((&e, 2)));
    w.run(&joao, &[two], outs(vec![plain(100 * CKB, &org), plain(100 * CKB, &org)])).expect("two outputs");
}
#[test]
fn a_royalty_that_rounds_to_nothing_needs_no_output() {
    let (mut w, e, b, ana, joao) = one(T { royalty: 1, ..CLOSED });
    let tok = w.token(1);
    let s = Sale { currency: hash(&tok), ..Sale::fixed(hash(&ana), 9_999) };
    let b = w.listed(&b, &s);
    let a = w.fill(&b, &s, &joao, 0, 1, Some((&e, 0)));
    refused(w.run(&joao, &[a.clone()], outs(vec![coin(150 * CKB, &ana, &tok, 9_998)])), 27);
    w.run(&joao, &[a], outs(vec![coin(150 * CKB, &ana, &tok, 9_999)])).expect("no royalty output");
}

// ---- open mint ----
#[test]
fn a_mint_paid_in_a_token_and_one_that_stays_bound() {
    let mut w = W::new();
    let tok = w.token(1);
    let (org, ana) = (w.org.clone(), w.ana.clone());
    let e = w.event(T { flags: 1, price: 7, currency: hash(&tok), ..CLOSED }, 1);
    let a = w.mint(&e, &ana, 1);
    refused(w.run(&ana, &[a.clone()], outs(vec![plain(1000 * CKB, &org)])), 27);
    refused(w.run(&ana, &[a.clone()], outs(vec![coin(150 * CKB, &org, &tok, 6)])), 27);
    w.run(&ana, &[a], outs(vec![coin(150 * CKB, &org, &tok, 7)])).expect("mint");
    let a = w.mint(&e.with(1), &ana, 1);
    refused(w.run(&ana, &[a], outs(vec![coin(150 * CKB, &org, &tok, 7)])), 24);

    let mut w = W::new();
    let (org, ana) = (w.org.clone(), w.ana.clone());
    let e = w.event(T { flags: 3, ..CLOSED }, 5);
    let a = w.mint(&e, &ana, 77);
    w.run(&ana, &[a], D()).expect("free mint, index ignored");
    let b = B { id: e.id, n: 1, content: ZERO, seq: 0, owner: hash(&ana), flags: 2, royalty: 0, listing: ZERO };
    let a = w.transfer(&b, hash(&org), &Who::Actor);
    refused(w.run(&ana, &[a], D()), 45);
    let e = Ev { t: CLOSED, ..e };
    let a = w.mint(&e, &ana, 1);
    refused(w.run(&ana, &[a], D()), 33);
}

// ---- swaps ----
#[test]
fn a_swap_of_two_keys_sent_by_a_third() {
    let (z, p) = (key(1), pkey(2));
    let mut w = W::new();
    let mut e = w.event(T { royalty: 100, ..CLOSED }, 9);
    let (ana, joao) = (w.ana.clone(), w.joao.clone());
    let (x, y) = (w.give(&mut e, key_owner(&z)), w.give(&mut e, pass_owner(&p)));
    let x = w.listed(&x, &Sale::fixed(hash(&ana), 5));
    let y = w.listed(&y, &Sale::fixed(hash(&ana), 6));
    let honest = w.swap(&x, &y, &Who::Key(&z, 0), &Who::Pass(&p, 0));
    // one side's signature alone moves nothing
    let mut half = w.swap(&x, &y, &Who::Key(&z, 0), &Who::Actor);
    refused(w.run(&joao, &[half.clone()], D()), 21);
    half.f[0] = 3;
    assert!(w.run(&joao, &[half], D()).is_err());
    println!("swap of a key and a passkey: {} cycles", w.run(&joao, &[honest.clone()], D()).expect("swap"));
    assert_eq!(w.get(&x.key()), x.to(y.owner).value());
    assert_eq!(w.get(&y.key()), y.to(x.owner).value());
    assert!(w.run(&joao, &[honest], D()).is_err(), "a swap works once");
}
#[test]
fn a_swap_is_for_that_badge_at_that_seq() {
    let z = key(1);
    let mut w = W::new();
    let mut e = w.event(CLOSED, 9);
    let ana = w.ana.clone();
    let x = w.give(&mut e, key_owner(&z));
    let y = w.give(&mut e, hash(&ana));
    let other = w.give(&mut e, hash(&ana));
    let moved = B { seq: 4, ..y.clone() };
    for bad in [other, moved] {
        w.set(bad.key(), bad.value());
        let good = w.swap(&x, &y, &Who::Key(&z, 0), &Who::Actor);
        let mut a = w.swap(&x, &bad, &Who::Key(&z, 0), &Who::Actor);
        // zoe signed for y as it was; ana offers something else
        let n = a.f.len();
        let sig = 1 + 8 + 20 + 65;
        a.f[n - 1 - sig..n - 1].copy_from_slice(&good.f[good.f.len() - 1 - sig..good.f.len() - 1]);
        refused(w.run(&ana, &[a], D()), 37);
    }
}
#[test]
fn a_badge_swapped_with_itself_rejected() {
    let (mut w, _, b, ana, _) = one(CLOSED);
    let a = w.swap(&b, &b, &Who::Actor, &Who::Actor);
    refused(w.run(&ana, &[a], D()), 16);
}

// ---- cancelling, and the whole signed text ----
#[test]
fn unlist_ends_the_listing_and_every_text_signed_before() {
    let z = key(1);
    let mut w = W::new();
    let mut e = w.event(CLOSED, 9);
    let (ana, joao) = (w.ana.clone(), w.joao.clone());
    let b = w.give(&mut e, key_owner(&z));
    let s = Sale::fixed(hash(&ana), 100 * CKB as u128);
    let b = w.listed(&b, &s);
    let old = w.transfer(&b, hash(&joao), &Who::Key(&z, 0));
    let a = w.unlist(&b, &Who::Key(&z, 0));
    w.run(&joao, &[a], D()).expect("unlist");
    assert!(w.run(&joao, &[old], D()).is_err());
    let a = w.fill(&b.to(b.owner), &s, &joao, 0, 1, None);
    refused(w.run(&joao, &[a], outs(vec![plain(100 * CKB, &ana)])), 21);
    // with nothing listed it still cancels
    let a = w.unlist(&b.to(b.owner), &Who::Key(&z, 0));
    w.run(&joao, &[a], D()).expect("cancel");
}
#[test]
fn a_signed_listing_shows_every_term() {
    let (z, p) = (key(1), pkey(2));
    for (pass, full) in [(false, false), (false, true), (true, true)] {
        let mut w = W::new();
        let mut e = w.event(T { royalty: if full { 250 } else { 0 }, ..CLOSED }, 9);
        let (ana, joao, tok) = (w.ana.clone(), w.joao.clone(), w.token(1));
        let b = w.give(&mut e, if pass { pass_owner(&p) } else { key_owner(&z) });
        let mut s = Sale::fixed(hash(&ana), 12345);
        if full {
            s = Sale { only: hash(&joao), currency: hash(&tok), start: LIMIT - 1, end: 12345, t0: 1_700_000_000, t1: 1_700_086_400, ..s };
        }
        let who = || if pass { Who::Pass(&p, 1_800_000_000) } else { Who::Key(&z, 1_800_000_000) };
        let honest = w.list(&b, &s, &who());
        let o = || Opt { born: Some(1_750_000_000), ..D() };
        // the relayer changes one term and keeps the signature
        for bad in [Sale { pay_to: hash(&joao), ..s.clone() }, Sale { only: hash(&w.maria.clone()), ..s.clone() }, Sale { currency: [3; 32], ..s.clone() }, Sale { start: s.start - 1, end: s.end.min(s.start - 1), t0: 5, t1: 9, ..s.clone() }] {
            let bad = if bad.start == bad.end { Sale { t0: 0, t1: 0, ..bad } } else { bad };
            let mut a = w.list(&b, &bad, &who());
            let (n, m) = (a.f.len(), honest.f.len());
            let at = 1 + b.head().len() + 32 + 144;
            a.f.truncate(at);
            a.f.extend(&honest.f[at..m]);
            let _ = n;
            refused(w.run(&joao, &[a], o()), if pass { 43 } else { 37 });
        }
        println!("signed listing, passkey {pass}, full {full}: {} cycles", w.run(&joao, &[honest], o()).expect("the honest one"));
    }
}

// ---- moving between shards ----
struct Move {
    w: W,
    src: Source2,
    old: Ev,
    b: B,
    org: Script,
    ana: Script,
}
/// A source shard where the event (2 issued) and badge 1 were exported to this shard.
fn moving(t: T, owner: Option<W32>) -> Move {
    let mut w = W::new();
    let mut src = Source2::new(&mut w, 0x77);
    let (org, ana, here) = (w.org.clone(), w.ana.clone(), w.me());
    let old = Ev { id: [0xe5; 32], org: hash(&org), issuer: ZERO, from: ZERO, max: 3, issued: 2, meta: [5; 32], t: t.clone(), gone: ZERO };
    let b = B { id: old.id, n: 1, content: [9; 32], seq: 6, owner: owner.unwrap_or(hash(&ana)), flags: t.flags & 30, royalty: t.royalty, listing: ZERO };
    src.set(old.key(), old.exported(&here));
    src.set(b.key(), b.exported(&here));
    src.set([0xaa; 32], [1; 32]);
    Move { w, src, old, b, org, ana }
}
#[test]
fn an_event_and_its_badges_move_in_and_go_on() {
    let z = key(1);
    let Move { mut w, src, old, b, org, ana } = moving(T { royalty: 250, ..CLOSED }, Some(key_owner(&z)));
    let dep = src.cell(&mut w, None);
    let o = || Opt { first_deps: vec![dep.clone()], ..D() };
    let (a, mut e) = w.import_event(&old, &src, 0);
    println!("import event: {} cycles", w.run(&org, &[a.clone()], o()).expect("event"));
    refused(w.run(&org, &[a], o()), 21);
    let joao = w.joao.clone();
    let (a, nb) = w.import_badge(&e, &b, &src, 0);
    w.run(&joao, &[a.clone()], o()).expect("badge, sent by a stranger");
    refused(w.run(&joao, &[a], o()), 21);
    // the same key moves it here, and the organizer goes on issuing after the old numbers
    let a = w.transfer(&nb, hash(&ana), &Who::Key(&z, 0));
    w.run(&joao, &[a], D()).expect("transfer");
    let a = w.issue(&e, &[hash(&joao)]);
    w.run(&org, &[a], D()).expect("issue number 3");
    e.issued = 3;
    let a = w.issue(&e, &[hash(&joao)]);
    refused(w.run(&org, &[a], D()), 24);
}
#[test]
fn an_import_must_be_what_the_source_holds() {
    let Move { mut w, src, old, b, org, ana } = moving(BOUND, None);
    let dep = src.cell(&mut w, None);
    let o = |d: &OutPoint| Opt { first_deps: vec![d.clone()], ..D() };
    // someone else says the event is theirs
    let (a, _) = w.import_event(&old, &src, 0);
    refused(w.run(&ana, &[a], o(&dep)), 58);
    // more numbers, other terms
    for lie in [Ev { max: 9, ..old.clone() }, Ev { issued: 1, ..old.clone() }, Ev { t: CLOSED, ..old.clone() }, Ev { from: [1; 32], ..old.clone() }] {
        let (a, _) = w.import_event(&lie, &src, 0);
        refused(w.run(&org, &[a], o(&dep)), 49);
    }
    // no dep there, a dep that is not the source, a source of another version
    let (a, e) = w.import_event(&old, &src, 5);
    refused(w.run(&org, &[a], o(&dep)), 49);
    let (a, _) = w.import_event(&old, &src, u32::MAX);
    refused(w.run(&org, &[a], o(&dep)), 49);
    let stranger = Source2::new(&mut w, 0x78).cell(&mut w, Some([&[3u8][..], src.smt.root().as_slice(), &[3]].concat()));
    let (a, _) = w.import_event(&old, &src, 0);
    refused(w.run(&org, &[a.clone()], o(&stranger)), 49);
    for d in [[&[2u8][..], src.smt.root().as_slice(), &[3]].concat(), [&[3u8][..], src.smt.root().as_slice()].concat(), [&[3u8][..], src.smt.root().as_slice(), &[3, 3]].concat()] {
        let c = src.cell(&mut w, Some(d));
        refused(w.run(&org, &[a.clone()], o(&c)), 49);
    }
    w.run(&org, &[a], o(&dep)).expect("the honest event");
    // badges
    for lie in [B { owner: hash(&org), ..b.clone() }, B { content: [1; 32], ..b.clone() }, B { n: 2, ..b.clone() }] {
        let (a, _) = w.import_badge(&e, &lie, &src, 0);
        refused(w.run(&ana, &[a], o(&dep)), 49);
    }
    for n in [0, 3] {
        let (a, _) = w.import_badge(&e, &B { n, ..b.clone() }, &src, 0);
        refused(w.run(&ana, &[a], o(&dep)), 24);
    }
    // an event made here has no source
    let native = w.event(BOUND, 9);
    let (a, _) = w.import_badge(&native.with(2), &b, &src, 0);
    refused(w.run(&ana, &[a], o(&dep)), 49);
    // the badge stays bound
    let (a, nb) = w.import_badge(&e, &b, &src, 0);
    w.run(&ana, &[a], o(&dep)).expect("the honest badge");
    let a = w.transfer(&nb, hash(&org), &Who::Actor);
    refused(w.run(&ana, &[a], D()), 45);
}
#[test]
fn an_imported_event_is_within_its_own_cap() {
    // a source can be anything its maker wrote, so what it says is held to the same shape
    for (max, issued, code) in [(0, 0, 23), (0, 1, 23), (2, 3, 24), (2, 2, 0), (1, 0, 0), (u32::MAX, u32::MAX, 0)] {
        let Move { mut w, mut src, old, org, .. } = moving(CLOSED, None);
        let here = w.me();
        let e = Ev { max, issued, ..old };
        src.set(e.key(), e.exported(&here));
        let dep = src.cell(&mut w, None);
        let (a, _) = w.import_event(&e, &src, 0);
        let r = w.run(&org, &[a], Opt { first_deps: vec![dep], ..D() });
        if code == 0 { r.expect("within its cap"); } else { refused(r, code) }
    }
}
#[test]
fn exporting_an_event_does_not_strand_its_badges() {
    // the organizer brings the event in, and sends it on to a third shard before the badge arrives
    let Move { mut w, src, old, b, org, ana } = moving(T { royalty: 1000, ..CLOSED }, None);
    let dep = src.cell(&mut w, None);
    let o = || Opt { first_deps: vec![dep.clone()], ..D() };
    let (a, e) = w.import_event(&old, &src, 0);
    w.run(&org, &[a], o()).expect("event in");
    let a = w.export_event(&e, [8; 32]);
    w.run(&org, &[a], D()).expect("event out again");
    let (a, _) = w.import_badge(&e, &b, &src, 0);
    refused(w.run(&ana, &[a], o()), 21); // as if the event were still here
    let gone = Ev { gone: [8; 32], ..e.clone() };
    let (a, nb) = w.import_badge(&gone, &b, &src, 0);
    w.run(&ana, &[a], o()).expect("the badge still arrives");
    // and it can still be sold, with the royalty
    let joao = w.joao.clone();
    let s = Sale::fixed(hash(&ana), 1000 * CKB as u128);
    let nb = w.listed(&nb, &s);
    let pay = || outs(vec![plain(900 * CKB, &ana), plain(100 * CKB, &org)]);
    let lie = Ev { gone: [9; 32], ..e.clone() };
    let a = w.fill(&nb, &s, &joao, 0, 1, Some((&lie, 2)));
    refused(w.run(&joao, &[a], pay()), 21);
    let a = w.fill(&nb, &s, &joao, 0, 1, Some((&gone, 2)));
    w.run(&joao, &[a], pay()).expect("sold after the event left");
    // but nothing more is issued or minted
    let a = w.issue(&e, &[hash(&ana)]);
    refused(w.run(&org, &[a], D()), 21);
}
#[test]
fn a_source_cannot_bring_contents_the_event_did_not_commit() {
    let (c1, c2) = ([9u8; 32], [10u8; 32]);
    let leaf = |n: u32, c: &W32| h(&[&[0], &n.to_le_bytes(), c]);
    // the event has 3 numbers, so its contents are proven by 2 hashes
    let dna = h(&[&[1], &h(&[&[1], &leaf(1, &c1), &leaf(2, &c2)]), &ZERO]);
    let Move { mut w, mut src, old, b, org, ana } = moving(T { dna, ..CLOSED }, None);
    let here = w.me();
    // the organizer's own source says that number 2 has another content
    let fake = B { n: 2, content: [66; 32], ..b.clone() };
    src.set(fake.key(), fake.exported(&here));
    let dep = src.cell(&mut w, None);
    let o = || Opt { first_deps: vec![dep.clone()], ..D() };
    let (a, e) = w.import_event(&old, &src, 0);
    w.run(&org, &[a], o()).expect("event");
    w.path = Some(vec![leaf(1, &c1), ZERO]);
    let (a, _) = w.import_badge(&e, &fake, &src, 0);
    refused(w.run(&org, &[a], o()), 34);
    w.path = None;
    let (a, _) = w.import_badge(&e, &b, &src, 0);
    refused(w.run(&ana, &[a], o()), 34);
    w.path = Some(vec![leaf(2, &c2), ZERO]);
    let (a, _) = w.import_badge(&e, &b, &src, 0);
    w.run(&ana, &[a], o()).expect("the content committed for number 1");
}
#[test]
fn a_very_long_payload_is_refused_by_name() {
    let (mut w, _, b, ana, joao) = one(CLOSED);
    let a = w.transfer(&b, hash(&joao), &Who::Actor);
    for (n, code) in [(499_000usize, 0), (500_100, 15)] {
        // bytes after the proof: read, and then refused
        let r = w.run(&ana, &[a.clone()], Opt { payload: Some([&[1u8, 0][..], &a.f, &vec![0x4f; n]].concat()), ..D() });
        let e = r.expect_err("not a proof");
        assert!(if code == 15 { e.contains("error code 15 ") } else { e.contains("error code 30 ") || e.contains("error code 21 ") }, "{n}: {e}");
    }
}
#[test]
fn an_export_to_another_place_does_not_come_in_here() {
    let Move { mut w, mut src, old, b, org, ana } = moving(CLOSED, None);
    src.set(old.key(), old.exported(&[1; 32]));
    let dep = src.cell(&mut w, None);
    let o = || Opt { first_deps: vec![dep.clone()], ..D() };
    let (a, e) = w.import_event(&old, &src, 0);
    refused(w.run(&org, &[a], o()), 49);
    src.set(b.key(), b.exported(&[1; 32]));
    w.set(e.key(), e.value());
    let dep = src.cell(&mut w, None);
    let (a, _) = w.import_badge(&e, &b, &src, 0);
    refused(w.run(&ana, &[a], Opt { first_deps: vec![dep], ..D() }), 49);
}
#[test]
fn a_shard_is_not_its_own_source() {
    // export to itself, then import from itself: the input cell cannot be a dep, but an old copy of
    // the type's data could be shown by a forged world; the rule refuses the name outright
    let Move { mut w, src, old, org, .. } = moving(CLOSED, None);
    let here = w.me();
    let me = Source2 { smt: src.smt, ty: here, script: w.ty.clone() };
    let dep = me.cell(&mut w, None);
    let (a, _) = w.import_event(&old, &me, 0);
    refused(w.run(&org, &[a], Opt { first_deps: vec![dep], ..D() }), 49);
}
#[test]
fn export_carries_the_rules_and_closes_the_badge() {
    for t in [BOUND, T { royalty: 77, ..CLOSED }] {
        let (mut w, e, b, ana, joao) = one(t);
        let org = w.org.clone();
        let a = w.export(&b, ZERO, &Who::Actor);
        refused(w.run(&ana, &[a], D()), 42);
        let a = w.export(&b, [8; 32], &Who::Actor);
        w.run(&ana, &[a], D()).expect("export");
        assert_eq!(w.get(&b.key()), b.exported(&[8; 32]));
        let a = w.burn(&b, &Who::Actor);
        refused(w.run(&ana, &[a], D()), 21);
        let a = w.export_event(&e, ZERO);
        refused(w.run(&org, &[a], D()), 42);
        let a = w.export_event(&e, [8; 32]);
        w.run(&org, &[a], D()).expect("export event");
        let a = w.issue(&e, &[hash(&joao)]);
        refused(w.run(&org, &[a], D()), 21);
    }
}

// ---- the cell ----
#[test]
fn the_cell_keeps_its_rules() {
    let go = |code: i8, f: &dyn Fn(&W, &mut Opt)| {
        let (mut w, _, b, ana, joao) = one(CLOSED);
        let a = w.transfer(&b, hash(&joao), &Who::Actor);
        let mut o = D();
        f(&w, &mut o);
        let r = w.run(&ana, &[a], o);
        if code == 0 { r.map(|_| ()).expect("honest") } else { refused(r, code) }
    };
    go(0, &|_, _| {});
    go(20, &|_, o| o.cap = Some(CAP - 1));
    go(0, &|_, o| o.cap = Some(CAP + 1));
    go(18, &|_, o| o.second_actor = true);
    go(17, &|_, o| o.no_actor = true);
    go(28, &|_, o| o.drop_output = true);
    go(19, &|w, o| o.out_lock = Some(w.ana.clone()));
    go(41, &|_, o| { o.heat = 16; o.cap = Some(CAP) });
    go(0, &|_, o| o.heat = 16);
    go(0, &|_, o| { o.heat = 20; o.since = 0x80 << 56 | 3; o.cap = Some(CAP) });
    go(40, &|_, o| { o.heat = 56; o.cap = Some(CAP * 1000) });
    // the output says another heat than the rule gives (0 and rested nothing: 1)
    for heat in [0u8, 2, 255] {
        let (mut w, _, b, ana, joao) = one(CLOSED);
        let a = w.transfer(&b, hash(&joao), &Who::Actor);
        let mut after = W::new();
        std::mem::swap(&mut after.smt, &mut w.smt);
        let keys: Vec<sparse_merkle_tree::H256> = { let mut k: Vec<sparse_merkle_tree::H256> = a.ch.iter().map(|c| c.0.into()).collect(); k.sort(); k };
        let (old, proof) = (after.root(), after.smt.merkle_proof(keys.clone()).unwrap().compile(keys).unwrap().0);
        for (k, v) in &a.ch {
            after.set(*k, *v);
        }
        let new = after.root();
        let payload = [&[1u8, 0][..], &a.f, &proof].concat();
        let data = |heat: u8| Some([&[3u8][..], &new, &[heat]].concat());
        refused(w.send(&ana, old, new, payload.clone(), &Opt { data: data(heat), ..D() }), 39);
        w.send(&ana, old, new, payload, &Opt { data: data(1), ..D() }).expect("the heat of the rule");
    }
    for d in [vec![], vec![3; 33], vec![3; 35], [&[2u8][..], &[0; 33]].concat(), [&[4u8][..], &[0; 33]].concat()] {
        go(14, &move |_, o| o.data = Some(d.clone()));
    }
}
#[test]
fn a_badge_at_the_last_seq_can_only_leave() {
    let z = key(1);
    let mut w = W::new();
    let mut e = w.event(CLOSED, 9);
    let (ana, joao) = (w.ana.clone(), w.joao.clone());
    let mut b = w.give(&mut e, hash(&ana));
    b.seq = u32::MAX;
    let y = w.give(&mut e, key_owner(&z));
    w.set(b.key(), b.value());
    let s = Sale::fixed(hash(&ana), 100 * CKB as u128);
    for a in [w.transfer(&b, hash(&joao), &Who::Actor), w.list(&b, &s, &Who::Actor), w.unlist(&b, &Who::Actor), w.swap(&b, &y, &Who::Actor, &Who::Key(&z, 0)), w.swap(&y, &b, &Who::Key(&z, 0), &Who::Actor)] {
        refused2(w.run(&ana, &[a], D()), 16, 56);
    }
    let b = w.listed(&b, &s);
    let a = w.fill(&b, &s, &joao, 0, 1, None);
    refused2(w.run(&joao, &[a], outs(vec![plain(100 * CKB, &ana)])), 16, 56);
    let a = w.burn(&b, &Who::Actor);
    w.run(&ana, &[a], D()).expect("burn");
}

// ---- every action, cut short and with every byte changed ----
/// One honest transaction for each action, with the ranges of payload bytes the rule ignores.
fn honest() -> Vec<(&'static str, W, Script, A, Opt, Vec<std::ops::Range<usize>>)> {
    let (z, p) = (key(1), pkey(2));
    let mut v: Vec<(&'static str, W, Script, A, Opt, Vec<std::ops::Range<usize>>)> = vec![];
    let mut w = W::new();
    let org = w.org.clone();
    let (a, _) = w.create(&org, 1, &CLOSED, 3, b"{}");
    v.push(("create", w, org, a, D(), vec![]));
    w = W::new();
    let e = w.event(CLOSED, 9);
    let a = w.issue(&e, &[[7; 32], [8; 32]]);
    let org = w.org.clone();
    v.push(("issue", w, org, a, D(), vec![]));
    for (name, k) in [("transfer", 0), ("list", 1), ("unlist", 2), ("burn", 3), ("export", 4)] {
        let (w, _, b, ana, joao) = one(T { royalty: 9, ..CLOSED });
        let s = Sale { only: hash(&joao), start: 9, end: 4, t0: 1, t1: 5, ..Sale::fixed(hash(&ana), 1) };
        let a = match k { 0 => w.transfer(&b, hash(&joao), &Who::Actor), 1 => w.list(&b, &s, &Who::Actor), 2 => w.unlist(&b, &Who::Actor), 3 => w.burn(&b, &Who::Actor), _ => w.export(&b, [4; 32], &Who::Actor) };
        v.push((name, w, ana, a, D(), vec![]));
    }
    let (mut w, e, b, ana, joao) = one(T { royalty: 1000, ..CLOSED });
    let org = w.org.clone();
    let s = Sale { start: 2000 * CKB as u128, end: 1000 * CKB as u128, t0: 10, t1: 20, ..Sale::fixed(hash(&ana), 1) };
    let b = w.listed(&b, &s);
    let a = w.fill(&b, &s, &joao, 0, 1, Some((&e, 2)));
    v.push(("fill", w, joao.clone(), a, Opt { headers: vec![20], ..outs(vec![plain(900 * CKB, &ana), plain(100 * CKB, &org)]) }, vec![]));
    let (mut w, _, b, ana, joao) = one(CLOSED);
    let s = Sale::fixed(hash(&ana), 100 * CKB as u128);
    let b = w.listed(&b, &s);
    let a = w.fill(&b, &s, &joao, 0, 1, None);
    let at = 2 + 1 + 75 + 32 + 144 + 32;
    v.push(("fixed fill", w, joao.clone(), a, outs(vec![plain(100 * CKB, &ana)]), vec![at..at + 4])); // header is ignored
    w = W::new();
    let (org, ana) = (w.org.clone(), w.ana.clone());
    let e = w.event(T { flags: 1, price: 100 * CKB as u128, ..CLOSED }, 9);
    let a = w.mint(&e, &ana, 1);
    v.push(("mint", w, ana.clone(), a, outs(vec![plain(100 * CKB, &org)]), vec![]));
    w = W::new();
    let ana = w.ana.clone();
    let mut e = w.event(CLOSED, 9);
    let (x, y) = (w.give(&mut e, key_owner(&z)), w.give(&mut e, pass_owner(&p)));
    let a = w.swap(&x, &y, &Who::Key(&z, 500), &Who::Pass(&p, 600));
    v.push(("swap", w, ana.clone(), a, Opt { born: Some(499), ..D() }, vec![]));
    let a = { let m = moving(CLOSED, None); let mut w = m.w; let dep = m.src.cell(&mut w, None); let (a, _) = w.import_event(&m.old, &m.src, 0); v.push(("import event", w, m.org, a.clone(), Opt { first_deps: vec![dep], ..D() }, vec![])); a };
    drop(a);
    let m = moving(CLOSED, None);
    let mut w = m.w;
    let dep = m.src.cell(&mut w, None);
    let (_, e) = w.import_event(&m.old, &m.src, 0);
    w.set(e.key(), e.value());
    let (a, _) = w.import_badge(&e, &m.b, &m.src, 0);
    v.push(("import badge", w, m.ana, a, Opt { first_deps: vec![dep], ..D() }, vec![]));
    let (w, e, _, _, _) = one(CLOSED);
    let a = w.export_event(&e, [6; 32]);
    let org = w.org.clone();
    v.push(("export event", w, org, a, D(), vec![]));
    let (w, e, _, ana, joao) = one(CLOSED);
    let (a, _) = w.hand_over(&e, hash(&ana), hash(&joao), 1);
    let org = w.org.clone();
    v.push(("hand over", w, org, a, outs(vec![plain(100 * CKB, &ana)]), vec![]));
    let (w, e, _, _, joao) = one(CLOSED);
    let (a, _) = w.hand_over(&e, e.org, hash(&joao), 1);
    let at = 2 + 1 + 32 + 219 + 32 + 64;
    let org = w.org.clone();
    v.push(("new issuer", w, org, a, D(), vec![at..at + 4])); // index is ignored
    for amend in [false, true] {
        let (mut w, e, b, ana, joao) = one(T { flags: 30, ..CLOSED });
        let b = w.listed(&b, &Sale::fixed(hash(&ana), 5));
        let a = if amend { w.amend(&b, hash(&joao), [0x44; 32], &e).0 } else { w.revoke(&b, &e) };
        let org = w.org.clone();
        v.push((if amend { "amend" } else { "revoke" }, w, org, a, D(), vec![]));
    }
    v
}
#[test]
fn every_action_cut_short_is_refused() {
    for (name, mut w, actor, a, o, _) in honest() {
        for n in 0..a.f.len() {
            let payload = Some([&[1u8, 0][..], &a.f[..n]].concat());
            let r = w.run(&actor, &[a.clone()], Opt { payload, ..o.clone() });
            // most say the action is cut; a field may be refused for its value before that
            assert!(r.is_err(), "{name} cut at {n} passed");
        }
    }
}
#[test]
fn every_byte_of_every_action_counts() {
    for (name, mut w, actor, a, o, ignored) in honest() {
        // build the honest payload once, by hand, to change it
        let keys: Vec<sparse_merkle_tree::H256> = { let mut k: Vec<sparse_merkle_tree::H256> = a.ch.iter().map(|c| c.0.into()).collect(); k.sort(); k.dedup(); k };
        let proof = w.smt.merkle_proof(keys.clone()).unwrap().compile(keys).unwrap().0;
        let good = [&[1u8, 0][..], &a.f, &proof].concat();
        let old = w.root();
        let mut after = W::new();
        after.smt = std::mem::take(&mut w.smt);
        for (k, v) in &a.ch {
            after.set(*k, *v);
        }
        let new = after.root();
        w.send(&actor, old, new, good.clone(), &o).unwrap_or_else(|e| panic!("{name}, honest: {e}"));
        let mut free = 0;
        for i in 0..good.len() {
            for x in [1u8, 0x80] {
                let mut bad = good.clone();
                bad[i] ^= x;
                let r = w.send(&actor, old, new, bad, &o);
                if ignored.iter().any(|g| g.contains(&i)) {
                    assert!(r.is_ok(), "{name}: byte {i} is said to be ignored");
                    free += 1;
                } else {
                    assert!(r.is_err(), "{name}: byte {i} ^ {x} passed");
                }
            }
        }
        let long = [&good[..], &[0x4f]].concat();
        assert!(w.send(&actor, old, new, long, &o).is_err(), "{name}: something after the proof");
        println!("{name}: {} bytes, {free} changes ignored by rule", good.len());
    }
}

// ---- many at once ----
#[test]
fn thirty_two_signed_actions_in_one_transaction() {
    let mut w = W::new();
    let mut e = w.event(CLOSED, 99);
    let joao = w.joao.clone();
    for (n, pass) in [(32usize, false), (32, true)] {
        let ks: Vec<_> = (0..n).map(|i| key(i as u8 + 1)).collect();
        let ps: Vec<_> = (0..n).map(|i| pkey(i as u8 + 1)).collect();
        let bs: Vec<B> = (0..n).map(|i| w.give(&mut e, if pass { pass_owner(&ps[i]) } else { key_owner(&ks[i]) })).collect();
        let acts: Vec<A> = bs.iter().enumerate().map(|(i, b)| w.transfer(b, [9; 32], &if pass { Who::Pass(&ps[i], 0) } else { Who::Key(&ks[i], 0) })).collect();
        let size: usize = acts.iter().map(|a| a.f.len()).sum();
        let c = w.run(&joao, &acts, D()).expect("a full batch");
        println!("{n} signed transfers, passkey {pass}: {c} cycles, {size} bytes of actions");
    }
    let b = w.give(&mut e, hash(&joao));
    let mut now = b;
    let mut acts = vec![];
    for _ in 0..33 {
        acts.push(w.transfer(&now, hash(&joao), &Who::Actor));
        now = now.to(hash(&joao));
    }
    refused(w.run(&joao, &acts, D()), 25);
    acts.pop();
    w.run(&joao, &acts, D()).expect("32 moves of one badge");
}

#[test]
fn one_issue_is_of_32_badges_at_most() {
    let mut w = W::new();
    let (org, ana) = (w.org.clone(), hash(&w.ana));
    let e = w.event(CLOSED, 100);
    refused(w.run(&org, &[w.issue(&e, &[])], D()), 25);
    refused(w.run(&org, &[w.issue(&e, &[ana; 33])], D()), 25);
    w.run(&org, &[w.issue(&e, &[ana; 32])], D()).expect("32");
}

#[test]
fn a_badge_cannot_be_given_to_nobody() {
    let (mut w, _, b, ana, _) = one(CLOSED);
    let a = w.transfer(&b, ZERO, &Who::Actor);
    refused(w.run(&ana, &[a], D()), 26);
    // nor bought from nobody, even if the tree says so
    let ghost = B { owner: ZERO, ..b };
    let s = Sale::fixed(hash(&ana), 100 * CKB as u128);
    w.set(ghost.key(), ghost.value());
    let ghost = w.listed(&ghost, &s);
    let a = w.fill(&ghost, &s, &ana, 0, 1, None);
    refused(w.run(&ana, &[a], outs(vec![plain(100 * CKB, &ana)])), 26);
}
#[test]
fn an_unknown_algorithm_is_refused_even_for_its_own_owner() {
    // the tree holds an owner made with algorithm 2, and the signature is a good one of algorithm 0
    let z = key(1);
    for alg in [2u8, 17, 0xfe] {
        let mut w = W::new();
        let mut e = w.event(CLOSED, 9);
        let ana = w.ana.clone();
        let pkh = h(&[&z.pubkey().unwrap().serialize()]);
        let b = w.give(&mut e, h(&[b"k", &[alg], &pkh[..20]]));
        let mut a = w.transfer(&b, hash(&ana), &Who::Key(&z, 0));
        let at = 1 + b.head().len() + 64;
        assert_eq!(a.f[at], 0);
        a.f[at] = alg;
        refused(w.run(&ana, &[a], D()), 35);
    }
}
#[test]
fn the_guards_code_is_never_an_owner() {
    let (mut w, _, b, _, joao) = one(CLOSED);
    let own = w.lock.clone().as_builder().args(Bytes::from(vec![1u8]).pack()).build();
    let b = B { owner: hash(&own), ..b };
    w.set(b.key(), b.value());
    let a = w.transfer(&b, hash(&joao), &Who::Actor);
    let r = w.run(&own, &[a], D());
    // with the guard running, that cell's own lock refuses too, and may come first
    if alone("type") { refused(r, 17) } else { r.expect_err("a cell under the guard acted"); }
}

#[test]
fn a_second_action_starts_where_the_first_ended() {
    let (mut w, e, b, ana, joao) = one(CLOSED);
    let maria = w.maria.clone();
    // ana gives the badge twice in one transaction: the tree would only show the last
    let (first, second) = (w.transfer(&b, hash(&joao), &Who::Actor), w.transfer(&b, hash(&maria), &Who::Actor));
    refused(w.run(&ana, &[first.clone(), second], D()), 38);
    // the event issued twice from the same count: two badges with one number
    let org = w.org.clone();
    let one = w.issue(&e, &[hash(&ana)]);
    let again = w.issue(&e, &[hash(&joao)]);
    refused(w.run(&org, &[one, again], D()), 38);
    w.run(&ana, &[first], D()).expect("once");
}

#[test]
fn a_new_shard_is_empty_cold_and_under_the_guard() {
    use ckb_testtool::ckb_types::core::{ScriptHashType, TransactionBuilder};
    if alone("guard") {
        return; // a lock does not run when a cell is created
    }
    let ht = if std::env::var("SHARD_UPGRADABLE").is_ok() { ScriptHashType::Type } else { ckb_testtool::ckb_types::core::ScriptHashType::Data2 };
    let named = |ht: ScriptHashType, data: Vec<u8>, id: Option<u8>, own_lock: bool, extra: usize, two: bool| {
        let mut w = W::new();
        let ana = w.ana.clone();
        let c = w.ctx.create_cell(plain(10_000 * CKB, &ana).0, Bytes::new());
        let input = CellInput::new_builder().previous_output(c).build();
        // the type id rule: blake2b of the first input and the output index
        let tid = |i: u64| h(&[input.as_slice(), &i.to_le_bytes()]);
        let out = |w: &mut W, i: u64| {
            let args = [&id.map(|x| [x; 32]).unwrap_or(tid(i))[..], w.lock.code_hash().as_slice(), &vec![0u8; extra]].concat();
            let code = w.code.clone();
            let ty = w.ctx.build_script_with_hash_type(&code, ht, Bytes::from(args)).unwrap();
            let lock = if own_lock { w.lock.clone() } else { w.ana.clone() };
            CellOutput::new_builder().capacity(CAP.pack()).lock(lock).type_(Some(ty).pack()).build()
        };
        let first = out(&mut w, 0);
        let mut tx = TransactionBuilder::default().input(input.clone()).output(first.clone()).output_data(Bytes::from(data.clone()).pack());
        if two {
            tx = tx.output(first).output_data(Bytes::from(data).pack());
        }
        let tx = w.ctx.complete_tx(tx.build());
        w.ctx.verify_tx(&tx, 70_000_000).map_err(|e| format!("{e}"))
    };
    let go = |data, id, own_lock, extra, two| named(ht, data, id, own_lock, extra, two);
    let state = |v: u8, root: u8, heat: u8| [&[v][..], &[root; 32], &[heat]].concat();
    go(state(3, 0, 0), None, true, 0, false).expect("a new shard");
    // the same code named in another way
    refused(named(if ht == ScriptHashType::Data2 { ScriptHashType::Data1 } else { ScriptHashType::Data2 }, state(3, 0, 0), None, true, 0, false), 10);
    refused(go(state(3, 1, 0), None, true, 0, false), 13);
    refused(go(state(3, 0, 1), None, true, 0, false), 13);
    refused(go(state(2, 0, 0), None, true, 0, false), 14);
    refused(go(state(3, 0, 0), Some(7), true, 0, false), 11);
    refused(go(state(3, 0, 0), None, false, 0, false), 19);
    refused(go(state(3, 0, 0), None, true, 1, false), 10);
    assert!(go(state(3, 0, 0), None, true, 0, true).is_err());
}

// ---- passing an event on, and a second key that only issues ----
#[test]
fn an_event_is_handed_over_whole() {
    let mut w = W::new();
    let mut e = w.event(T { flags: 4, royalty: 1000, ..CLOSED }, 9);
    let (org, ana, joao, maria) = (w.org.clone(), w.ana.clone(), w.joao.clone(), w.maria.clone());
    let b = w.give(&mut e, hash(&joao));
    let cell = |to: &Script| outs(vec![plain(61 * CKB, to)]);
    let (a, _) = w.hand_over(&e, hash(&ana), ZERO, 1);
    refused(w.run(&ana, &[a.clone()], cell(&ana)), 58);
    // no cell for her, one of someone else, one with a type
    refused(w.run(&org, &[a.clone()], D()), 27);
    refused(w.run(&org, &[a.clone()], cell(&joao)), 27);
    let tok = w.token(1);
    refused(w.run(&org, &[a.clone()], outs(vec![coin(150 * CKB, &ana, &tok, 5)])), 27);
    let (nobody, _) = w.hand_over(&e, ZERO, ZERO, 1);
    refused(w.run(&org, &[nobody], cell(&ana)), 26);
    let (same, _) = w.hand_over(&e, hash(&org), ZERO, 1);
    refused(w.run(&org, &[same], cell(&org)), 16);
    w.run(&org, &[a], cell(&ana)).expect("hand over");
    let new = Ev { org: hash(&ana), ..e.clone() };
    assert_eq!(w.get(&e.key()), new.value());
    // the old one has nothing left: with the true fields 58, with the old ones the tree says no
    for (ev, code) in [(&new, 58), (&e, 21)] {
        let a = w.issue(ev, &[hash(&org)]);
        refused(w.run(&org, &[a], D()), code);
        let a = w.revoke(&b, ev);
        refused(w.run(&org, &[a], D()), code);
        let (a, _) = w.hand_over(ev, hash(&maria), ZERO, 1);
        refused(w.run(&org, &[a], cell(&maria)), code);
        let a = w.export_event(ev, [8; 32]);
        refused(w.run(&org, &[a], D()), code);
    }
    // the royalty follows
    let s = Sale::fixed(hash(&joao), 1000 * CKB as u128);
    let b = w.listed(&b, &s);
    let a = w.fill(&b, &s, &maria, 0, 1, Some((&new, 2)));
    let pay = |to: &Script| outs(vec![plain(900 * CKB, &joao), plain(100 * CKB, to)]);
    refused(w.run(&maria, &[a.clone()], pay(&org)), 27);
    w.run(&maria, &[a], pay(&ana)).expect("sold");
    let a = w.issue(&new, &[hash(&org)]);
    w.run(&ana, &[a], D()).expect("she issues");
    let a = w.revoke(&b.to(hash(&maria)), &new.with(2));
    w.run(&ana, &[a], D()).expect("she revokes");
}
#[test]
fn one_cell_does_not_hand_over_two_events() {
    let mut w = W::new();
    let (org, ana) = (w.org.clone(), w.ana.clone());
    let e = w.event(CLOSED, 9);
    let f = Ev { id: [0xf0; 32], ..e.clone() };
    w.set(f.key(), f.value());
    let two = |w: &W, i, j| [w.hand_over(&e, hash(&ana), ZERO, i).0, w.hand_over(&f, hash(&ana), ZERO, j).0];
    let a = two(&w, 1, 1);
    refused(w.run(&org, &a, outs(vec![plain(61 * CKB, &ana)])), 27);
    let a = two(&w, 1, 2);
    w.run(&org, &a, outs(vec![plain(61 * CKB, &ana), plain(61 * CKB, &ana)])).expect("a cell each");
}
#[test]
fn an_issuer_only_issues() {
    let mut w = W::new();
    let (org, ana, joao) = (w.org.clone(), w.ana.clone(), w.joao.clone());
    let (a, e) = w.create2(&org, hash(&ana), 3, &T { flags: 28, ..CLOSED }, 9, b"{}");
    w.run(&org, &[a], D()).expect("create with an issuer");
    let a = w.issue(&e, &[hash(&joao)]);
    refused(w.run(&joao, &[a.clone()], D()), 58);
    w.run(&ana, &[a], D()).expect("the issuer issues");
    let e = e.with(1);
    let b = B { id: e.id, n: 1, content: [1; 32], seq: 0, owner: hash(&joao), flags: 28, royalty: 0, listing: ZERO };
    let a = w.revoke(&b, &e);
    refused(w.run(&ana, &[a], D()), 58);
    let (a, _) = w.amend(&b, hash(&ana), [2; 32], &e);
    refused(w.run(&ana, &[a], D()), 58);
    let (a, _) = w.hand_over(&e, hash(&ana), ZERO, 1);
    refused(w.run(&ana, &[a], outs(vec![plain(61 * CKB, &ana)])), 58);
    let a = w.export_event(&e, [8; 32]);
    refused(w.run(&ana, &[a], D()), 58);
    let a = w.issue(&e, &[hash(&joao)]);
    w.run(&org, &[a], D()).expect("the organizer still issues");
    // replaced: the old issuer stops
    let (a, n) = w.hand_over(&e.with(2), hash(&org), ZERO, 0);
    w.run(&org, &[a], D()).expect("no issuer from here on, and no cell needed");
    let a = w.issue(&n, &[hash(&joao)]);
    refused(w.run(&ana, &[a], D()), 58);
}
#[test]
fn an_event_moves_with_its_issuer_and_only_by_its_organizer() {
    let mut w = W::new();
    let mut src = Source2::new(&mut w, 0x77);
    let (org, ana, here) = (w.org.clone(), w.ana.clone(), w.me());
    let old = Ev { id: [0xe5; 32], org: hash(&org), issuer: hash(&ana), from: ZERO, max: 3, issued: 0, meta: [5; 32], t: CLOSED, gone: ZERO };
    src.set(old.key(), old.exported(&here));
    let dep = src.cell(&mut w, None);
    let o = || Opt { first_deps: vec![dep.clone()], ..D() };
    let (a, e) = w.import_event(&old, &src, 0);
    refused(w.run(&ana, &[a.clone()], o()), 58);
    let (lie, _) = w.import_event(&Ev { issuer: ZERO, ..old.clone() }, &src, 0);
    refused(w.run(&org, &[lie], o()), 49);
    w.run(&org, &[a], o()).expect("event in");
    let a = w.issue(&e, &[[7; 32]]);
    w.run(&ana, &[a], D()).expect("the issuer goes on");
}

// ---- powers of an organizer, only where the event was born with them ----
#[test]
fn each_power_needs_its_own_flag() {
    for flags in (0..32u8).filter(|f| f & 1 == 0) {
        let t = T { flags, ..CLOSED };
        let fresh = || {
            let (mut w, e, b, ana, joao) = one(t.clone());
            let b = w.listed(&b, &Sale::fixed(hash(&ana), 5));
            (w, e, b, joao)
        };
        let mut check = |need: u8, f: &dyn Fn(&W, &B, &Ev, W32) -> A, after: &dyn Fn(&B, W32) -> W32| {
            let (mut w, e, b, joao) = fresh();
            let org = w.org.clone();
            let a = f(&w, &b, &e, hash(&joao));
            let r = w.run(&org, &[a], D());
            if flags & need != need {
                refused(r, 59);
                return;
            }
            r.unwrap_or_else(|x| panic!("flags {flags} need {need}: {x}"));
            assert_eq!(w.get(&b.key()), after(&b, hash(&joao)));
        };
        check(4, &|w, b, e, _| w.revoke(b, e), &|_, _| REVOKED);
        check(8, &|w, b, e, to| w.amend(b, to, b.content, e).0, &|b, to| b.to(to).value());
        check(16, &|w, b, e, _| w.amend(b, b.owner, [0x55; 32], e).0, &|b, _| B { content: [0x55; 32], ..b.to(b.owner) }.value());
        check(24, &|w, b, e, to| w.amend(b, to, [0x55; 32], e).0, &|b, to| B { content: [0x55; 32], ..b.to(to) }.value());
    }
}
#[test]
fn nobody_else_has_a_power() {
    let (mut w, e, b, ana, joao) = one(T { flags: 28, ..CLOSED });
    let org = w.org.clone();
    for who in [&ana, &joao] {
        let a = w.revoke(&b, &e);
        refused(w.run(who, &[a], D()), 58);
        let (a, _) = w.amend(&b, hash(&joao), [2; 32], &e);
        refused(w.run(who, &[a], D()), 58);
        // saying the event is theirs
        let lie = Ev { org: hash(who), ..e.clone() };
        let a = w.revoke(&b, &lie);
        refused(w.run(who, &[a], D()), 21);
        let (a, _) = w.amend(&b, hash(&joao), [2; 32], &lie);
        refused(w.run(who, &[a], D()), 21);
    }
    let (a, _) = w.amend(&b, ZERO, b.content, &e);
    refused(w.run(&org, &[a], D()), 26);
    let (a, _) = w.amend(&b, b.owner, b.content, &e);
    refused(w.run(&org, &[a], D()), 16);
    for a in [w.revoke(&B { owner: ZERO, ..b.clone() }, &e), w.amend(&B { owner: ZERO, ..b.clone() }, hash(&joao), b.content, &e).0] {
        refused(w.run(&org, &[a], D()), 26);
    }
}
#[test]
fn a_power_cannot_be_claimed_for_a_badge_without_it() {
    // the organizer of a plain event writes the flags in the badge, in the event, or in both
    let (mut w, e, b, _, joao) = one(CLOSED);
    let org = w.org.clone();
    let (bad, ev) = (B { flags: 28, ..b.clone() }, Ev { t: T { flags: 28, ..CLOSED }, ..e.clone() });
    let a = [w.revoke(&bad, &e), w.amend(&bad, hash(&joao), b.content, &e).0];
    for a in a { refused(w.run(&org, &[a], D()), 32); }
    let a = [w.revoke(&bad, &ev), w.amend(&bad, hash(&joao), b.content, &ev).0];
    for a in a { refused(w.run(&org, &[a], D()), 21); }
    // nor over the badge of another organizer's event, with an event of his own
    let mine = Ev { id: [0x3e; 32], ..ev.clone() };
    w.set(mine.key(), mine.value());
    let mut a = w.revoke(&bad, &mine);
    a.ch[1] = (e.key(), mine.value()); // the script finds the event by the badge's id
    refused(w.run(&org, &[a], D()), 21);
}
#[test]
fn a_revoked_badge_is_over_and_an_amended_one_forgets_old_texts() {
    let z = key(1);
    let mut w = W::new();
    let mut e = w.event(T { flags: 28, ..CLOSED }, 9);
    let (org, ana, joao) = (w.org.clone(), w.ana.clone(), w.joao.clone());
    let b = w.give(&mut e, key_owner(&z));
    let old = w.transfer(&b, hash(&joao), &Who::Key(&z, 0));
    let sale = Sale::fixed(hash(&ana), 100 * CKB as u128);
    let b = w.listed(&b, &sale);
    let (a, n) = w.amend(&b, b.owner, [9; 32], &e);
    w.run(&org, &[a], D()).expect("amend");
    assert!(w.run(&joao, &[old], D()).is_err(), "signed before the change");
    let a = w.fill(&n, &sale, &joao, 0, 1, None);
    refused(w.run(&joao, &[a], outs(vec![plain(100 * CKB, &ana)])), 21);
    let a = w.transfer(&n, hash(&ana), &Who::Key(&z, 0));
    w.run(&joao, &[a], D()).expect("the key still owns it");
    let n = n.to(hash(&ana));
    let a = w.revoke(&n, &e);
    w.run(&org, &[a.clone()], D()).expect("revoke");
    for (who, a) in [(&org, a), (&org, w.amend(&n, hash(&joao), n.content, &e).0), (&ana, w.transfer(&n, hash(&joao), &Who::Actor)), (&ana, w.burn(&n, &Who::Actor)), (&ana, w.export(&n, [8; 32], &Who::Actor))] {
        refused(w.run(who, &[a], D()), 21);
    }
}
#[test]
fn a_burned_or_exported_badge_is_out_of_the_organizers_reach() {
    for leave in [false, true] {
        let (mut w, e, b, ana, joao) = one(T { flags: 28, ..CLOSED });
        let org = w.org.clone();
        let a = if leave { w.export(&b, [8; 32], &Who::Actor) } else { w.burn(&b, &Who::Actor) };
        w.run(&ana, &[a], D()).expect("gone");
        for a in [w.revoke(&b, &e), w.amend(&b, hash(&joao), b.content, &e).0] {
            refused(w.run(&org, &[a], D()), 21);
        }
    }
}
#[test]
fn powers_reach_bound_badges_and_those_left_behind_by_the_event() {
    let (mut w, e, b, _, joao) = one(T { flags: 30, ..CLOSED });
    let org = w.org.clone();
    let a = w.export_event(&e, [8; 32]);
    w.run(&org, &[a], D()).expect("the event leaves");
    let (a, _) = w.amend(&b, hash(&joao), b.content, &e);
    refused(w.run(&org, &[a], D()), 21);
    let gone = Ev { gone: [8; 32], ..e };
    let (a, n) = w.amend(&b, hash(&joao), b.content, &gone);
    w.run(&org, &[a], D()).expect("a lost passkey's bound badge goes to the new one");
    let a = w.transfer(&n, hash(&org), &Who::Actor);
    refused(w.run(&joao, &[a], D()), 45);
    let a = w.revoke(&n, &gone);
    w.run(&org, &[a], D()).expect("revoke");
}
#[test]
fn at_the_last_seq_the_organizer_can_only_revoke() {
    let (mut w, e, mut b, _, joao) = one(T { flags: 28, ..CLOSED });
    let org = w.org.clone();
    b.seq = u32::MAX;
    w.set(b.key(), b.value());
    let (a, _) = w.amend(&b, hash(&joao), b.content, &e);
    refused2(w.run(&org, &[a], D()), 16, 56);
    let a = w.revoke(&b, &e);
    w.run(&org, &[a], D()).expect("revoke");
}

// ---- badges for someone with no CKB ----
#[test]
fn someone_else_pays_and_a_passkey_receives() {
    let p = pkey(2);
    let mut w = W::new();
    let (org, ana, joao) = (w.org.clone(), w.ana.clone(), w.joao.clone());
    let e = w.event(T { flags: 1, price: 70 * CKB as u128, ..CLOSED }, 5);
    let a = w.mint_to(&e, ZERO, 1);
    refused(w.run(&ana, &[a], outs(vec![plain(70 * CKB, &org)])), 26);
    let a = w.mint_to(&e, pass_owner(&p), 1);
    w.run(&ana, &[a], outs(vec![plain(70 * CKB, &org)])).expect("mint for a passkey");
    let b = B { id: e.id, n: 1, content: ZERO, seq: 0, owner: pass_owner(&p), flags: 0, royalty: 0, listing: ZERO };
    let a = w.transfer(&b, hash(&joao), &Who::Pass(&p, 0));
    w.run(&ana, &[a], D()).expect("the passkey owns it");
    // and buys through someone else
    let b = b.to(hash(&joao));
    let s = Sale { only: pass_owner(&p), ..Sale::fixed(hash(&joao), 80 * CKB as u128) };
    let b = w.listed(&b, &s);
    let pay = || outs(vec![plain(80 * CKB, &joao)]);
    let a = w.fill(&b, &s, &ana, 0, 1, None);
    refused(w.run(&ana, &[a], pay()), 47);
    let a = w.fill_to(&b, &Sale { only: ZERO, ..s.clone() }, ZERO, 0, 1, None);
    refused(w.run(&ana, &[a], pay()), 26);
    let a = w.fill_to(&b, &s, pass_owner(&p), 0, 1, None);
    w.run(&ana, &[a], pay()).expect("bought for the passkey");
    assert_eq!(w.get(&b.key()), b.to(pass_owner(&p)).value());
}
/// With no key ever emptied, the root after an action is the tree's own whatever form the
/// siblings come in: nobody can leave a neighbour under a root that no proof reaches.
#[test]
fn no_action_empties_a_key() {
    for (name, _, _, a, _, _) in honest() {
        assert!(a.ch.iter().all(|c| c.1 != ZERO), "{name}");
    }
}
#[test]
fn a_number_has_one_content_whatever_the_organizer_commits() {
    let leaf = |n: u32, c: &W32| h(&[&[0], &n.to_le_bytes(), c]);
    let node = |a: &W32, b: &W32| h(&[&[1], a, b]);
    // number 2 at depth 1 and again at depth 2, with other contents
    let (a, b, x) = ([0xaa; 32], [0xbb; 32], [1; 32]);
    let dna = node(&node(&x, &leaf(2, &b)), &leaf(2, &a));
    for (max, good) in [(2u32, 1usize), (3, 2), (4, 2), (5, 0), (1, 0)] {
        for (content, path) in [(a, vec![node(&x, &leaf(2, &b))]), (b, vec![x, leaf(2, &a)])] {
            let mut w = W::new();
            let mut e = w.event(T { flags: 1, dna, ..CLOSED }, max);
            e.issued = 1;
            w.set(e.key(), e.value());
            let ana = w.ana.clone();
            let nb = B { id: e.id, n: 2, content, seq: 0, owner: hash(&ana), flags: 0, royalty: 0, listing: ZERO };
            let f = [&[8u8][..], &e.id, &e.fields(), &nb.owner, &content, &[path.len() as u8], &path.concat(), &0u32.to_le_bytes()].concat();
            let r = w.run(&ana, &[A { f, ch: vec![(e.key(), e.with(2).value()), (nb.key(), nb.value())] }], D());
            if max == 1 { refused(r, 24) } else if path.len() == good { r.expect("its one place"); } else { refused(r, 34) }
        }
    }
}
#[test]
fn the_largest_event_and_the_smallest_prove_their_contents() {
    let leaf = |n: u32, c: &W32| h(&[&[0], &n.to_le_bytes(), c]);
    for (max, d) in [(1u32, 0usize), (2, 1), (1 << 31, 31), ((1 << 31) + 1, 32), (u32::MAX, 32)] {
        for extra in [0isize, 1, -1] {
            let path = vec![[3; 32]; d];
            // the last number, at the far right of its tree or near it
            let n = max;
            let (mut cur, mut pos) = (leaf(n, &[5; 32]), n - 1);
            for p in &path { cur = if pos & 1 == 0 { h(&[&[1], &cur, p]) } else { h(&[&[1], p, &cur]) }; pos /= 2; }
            let len = d as isize + extra;
            if len < 0 { continue }
            let mut w = W::new();
            let mut e = w.event(T { flags: 1, dna: cur, ..CLOSED }, max);
            e.issued = max - 1;
            w.set(e.key(), e.value());
            let ana = w.ana.clone();
            let nb = B { id: e.id, n, content: [5; 32], seq: 0, owner: hash(&ana), flags: 0, royalty: 0, listing: ZERO };
            let f = [&[8u8][..], &e.id, &e.fields(), &nb.owner, &nb.content, &[len as u8], &vec![[3; 32]; len as usize].concat(), &0u32.to_le_bytes()].concat();
            let r = w.run(&ana, &[A { f, ch: vec![(e.key(), e.with(max).value()), (nb.key(), nb.value())] }], D());
            if extra == 0 { r.unwrap_or_else(|x| panic!("max {max}: {x}")); } else { refused(r, 34) }
        }
    }
}
#[test]
fn an_event_that_left_is_handed_over_at_the_source_too() {
    let (mut w, e, b, ana, joao) = one(T { flags: 12, royalty: 1000, ..CLOSED });
    let org = w.org.clone();
    let a = w.export_event(&e, [6; 32]);
    w.run(&org, &[a], D()).expect("export");
    let e = Ev { gone: [6; 32], ..e };
    let (a, _) = w.hand_over(&Ev { gone: ZERO, ..e.clone() }, hash(&joao), ZERO, 1);
    refused(w.run(&org, &[a], outs(vec![plain(61 * CKB, &joao)])), 21);
    let (a, n) = w.hand_over(&e, hash(&joao), ZERO, 1);
    refused(w.run(&ana, &[a.clone()], outs(vec![plain(61 * CKB, &joao)])), 58);
    w.run(&org, &[a], outs(vec![plain(61 * CKB, &joao)])).expect("hand over");
    assert_eq!(w.get(&n.key()), n.exported(&[6; 32]));
    let a = w.issue(&n, &[hash(&ana)]);
    refused(w.run(&joao, &[a], D()), 21);
    let a = w.revoke(&b, &n);
    refused(w.run(&org, &[a.clone()], D()), 58);
    w.run(&joao, &[a], D()).expect("the powers went with it");
}
#[test]
fn nothing_is_exported_to_the_shard_it_is_in() {
    let (mut w, e, b, ana, _) = one(CLOSED);
    let (org, me) = (w.org.clone(), w.me());
    let a = w.export(&b, me, &Who::Actor);
    refused(w.run(&ana, &[a], D()), 42);
    let a = w.export_event(&e, me);
    refused(w.run(&org, &[a], D()), 42);
}
#[test]
fn a_badge_of_nobody_does_not_come_in() {
    let m = moving(CLOSED, Some(ZERO));
    let mut w = m.w;
    let dep = m.src.cell(&mut w, None);
    let (_, e) = w.import_event(&m.old, &m.src, 0);
    w.set(e.key(), e.value());
    let (a, _) = w.import_badge(&e, &m.b, &m.src, 0);
    refused(w.run(&m.ana, &[a], Opt { first_deps: vec![dep], ..D() }), 26);
}
/// The listing is in the badge's value: it is bought for what it is listed for and nothing else.
#[test]
fn a_badge_is_sold_only_on_its_own_listing() {
    let (mut w, _, b, ana, joao) = one(CLOSED);
    let s = Sale::fixed(hash(&ana), 100 * CKB as u128);
    let cheap = Sale::fixed(hash(&ana), 1);
    let pay = || outs(vec![plain(100 * CKB, &ana)]);
    let a = w.fill(&b, &s, &joao, 0, 1, None);
    refused(w.run(&joao, &[a], pay()), 21);
    let b = w.listed(&b, &s);
    let a = w.fill(&b, &cheap, &joao, 0, 1, None);
    refused(w.run(&joao, &[a], pay()), 21);
    // an action that says it is not listed, or listed otherwise
    for l in [ZERO, cheap.hash()] {
        let a = w.transfer(&B { listing: l, ..b.clone() }, hash(&joao), &Who::Actor);
        refused(w.run(&ana, &[a], D()), 21);
    }
    let a = w.fill(&b, &s, &joao, 0, 1, None);
    w.run(&joao, &[a.clone()], pay()).expect("sold");
    refused(w.run(&joao, &[a], pay()), 21);
}

/// A proof of one key whose sibling at height `at` is `count` merges with empty neighbours, with
/// these heights marked as its bits. Any shape gives some root, so the rule has to look at it.
fn with_sibling(at: u8, count: u8, bits: &[usize]) -> Vec<u8> {
    let mut z = ZERO;
    for i in bits {
        z[i / 8] |= 1 << (i % 8);
    }
    [&[0x4c, 0x4f, at, 0x51, count][..], &[0x61; 32], &z, &[0x4f, 255 - at]].concat()
}
/// (count, heights with a bit, whether a tree has such a sibling at height 9)
const SIBLINGS: [(u8, &[usize], bool); 11] = [
    (1, &[], true), (1, &[8], true), (9, &[0, 8], true), (4, &[5, 8], true),
    (0, &[], false), (10, &[], false), (255, &[], false),
    (4, &[9], false), (4, &[255], false), (4, &[4], false), (9, &[8, 9], false),
];

#[test]
fn a_sibling_is_one_that_a_tree_has_there() {
    for (count, bits, fits) in SIBLINGS {
        let mut w = W::new();
        let ana = w.ana.clone();
        let (a, e) = w.create(&ana, 1, &CLOSED, 5, b"{}");
        let p = with_sibling(9, count, bits);
        let (before, after) = (root_from(&p, &[(e.key(), ZERO)]), root_from(&p, &[(e.key(), e.value())]));
        let r = w.send(&ana, before, after, [&[1, 0][..], &a.f, &p].concat(), &D());
        if fits { r.unwrap_or_else(|x| panic!("{count} {bits:?}: {x}")); } else { refused2(r, 30, 21) }
    }
}

#[test]
fn a_sibling_in_another_shard_is_held_to_the_same_shape() {
    for (count, bits, fits) in SIBLINGS {
        let Move { mut w, src, old, org, .. } = moving(CLOSED, None);
        let p = with_sibling(9, count, bits);
        let root = root_from(&p, &[(old.key(), old.exported(&w.me()))]);
        let dep = src.cell(&mut w, Some([&[3u8][..], &root, &[0]].concat()));
        let (mut a, _) = w.import_event(&old, &src, 0);
        a.f = [&[12u8][..], &old.id, &src.ty, &0u32.to_le_bytes(), &old.fields(), &(p.len() as u32).to_le_bytes(), &p].concat();
        let r = w.run(&org, &[a], Opt { first_deps: vec![dep], ..D() });
        if fits { r.unwrap_or_else(|x| panic!("{count} {bits:?}: {x}")); } else { refused(r, 49) }
    }
}

#[test]
fn hashes_without_a_commitment_are_refused() {
    let mut w = W::new();
    let (org, ana) = (w.org.clone(), hash(&w.ana));
    let e = w.event(T { flags: 1, ..CLOSED }, 5);
    let (issue, mint) = (w.issue(&e, &[ana]), w.mint_to(&e, ana, 0));
    // where `plen` is: the last byte of an issue of one, and before the payment index of a mint
    for (a, at) in [(&issue, issue.f.len() - 1), (&mint, mint.f.len() - 5)] {
        assert_eq!(a.f[at], 0);
        for n in [1u8, 3] {
            let mut bad = a.clone();
            bad.f.splice(at..=at, [&[n][..], &vec![7; 32 * n as usize]].concat());
            refused(w.run(&org, &[bad], D()), 34);
        }
    }
    w.run(&org, &[mint], D()).expect("with none it is a mint");
}

/// Whoever can write the source's cell could bring in badges that were never issued, also into an
/// event that has since been handed over. So a source is a shard with this one's code and guard.
#[test]
fn a_source_is_a_shard_of_the_same_rules() {
    use ckb_testtool::ckb_types::core::ScriptHashType::{Data1, Data2, Type};
    let build = |w: &mut W, how: u8| {
        let (code, any, guard) = (w.code.clone(), w.any.clone(), w.lock.code_hash());
        let args = |n: usize, g: &[u8]| Bytes::from([&vec![0x77u8; n][..], g].concat());
        let own = w.ty.hash_type();
        match how {
            0 => w.ty.clone().as_builder().args(args(32, guard.as_slice()).pack()).build(),
            1 => w.ctx.build_script(&any, args(32, guard.as_slice())).unwrap(),
            2 => w.ty.clone().as_builder().args(args(32, &[0x55; 32]).pack()).build(),
            3 => w.ty.clone().as_builder().args(args(31, guard.as_slice()).pack()).build(),
            4 => w.ty.clone().as_builder().args(args(33, guard.as_slice()).pack()).build(),
            5 => w.ty.clone().as_builder().args(args(0, guard.as_slice()).pack()).build(),
            8 => w.ty.clone().as_builder().args(args(32, &[guard.as_slice(), &[0]].concat()).pack()).build(),
            6 => {
                let x = w.ctx.deploy_cell(Bytes::from_static(b"another script"));
                w.ctx.build_script_with_hash_type(&x, if own == Data2.into() { Data2 } else { Type }, args(32, guard.as_slice())).unwrap()
            }
            _ => {
                let other = if own == Data1.into() { Data2 } else { Data1 };
                w.ctx.build_script_with_hash_type(&code, other, args(32, guard.as_slice())).unwrap()
            }
        }
    };
    for how in 0..9u8 {
        let mut w = W::new();
        let (org, here, script) = (w.org.clone(), w.me(), build(&mut w, how));
        let mut src = Source2 { smt: Smt::default(), ty: hash(&script), script };
        let old = Ev { id: [0xe5; 32], org: hash(&org), issuer: ZERO, from: ZERO, max: 3, issued: 2, meta: [5; 32], t: CLOSED, gone: ZERO };
        let b = B { id: old.id, n: 1, content: [9; 32], seq: 0, owner: hash(&w.ana), flags: 0, royalty: 0, listing: ZERO };
        src.set(old.key(), old.exported(&here));
        src.set(b.key(), b.exported(&here));
        let dep = src.cell(&mut w, None);
        let o = || Opt { first_deps: vec![dep.clone()], ..D() };
        let (a, e) = w.import_event(&old, &src, 0);
        let r = w.run(&org, &[a], o());
        if how == 0 { r.expect("a shard"); } else { refused(r, 49) }
        // and for a badge, even if the event is somehow there
        w.set(e.key(), e.value());
        let (a, _) = w.import_badge(&e, &b, &src, 0);
        let r = w.run(&org, &[a], o());
        if how == 0 { r.expect("a badge of a shard"); } else { refused(r, 49) }
    }
}

#[test]
fn a_passkey_signs_with_its_user_present_and_this_text() {
    let k = pkey(6);
    let (mut w, _, b, _, _) = one(CLOSED);
    let b = B { owner: pass_owner(&k), ..b };
    w.set(b.key(), b.value());
    let (me, to, maria) = (w.me(), hash(&w.joao), w.maria.clone());
    let honest = w.transfer(&b, to, &Who::Pass(&k, 0));
    let front = 1 + b.head().len() + 32 + 32;
    let t = b64url(text("transfer", &b, &[("to", hx(&to))], 0, &me).as_bytes());
    let other = b64url(text("transfer", &b, &[("to", hx(&hash(&w.maria)))], 0, &me).as_bytes());
    let ad = |n: usize, flags: u8| { let mut a = vec![0x11u8; n]; if n > 32 { a[32] = flags; } a };
    let full = |t: &str| format!("{{\"type\":\"webauthn.get\",\"challenge\":\"{t}\"");
    let good = full(&t);
    let cases: Vec<(&str, Vec<u8>, String, bool)> = vec![
        ("the shortest that is whole", ad(37, 1), good.clone(), true),
        ("with extensions and more fields", ad(200, 0xc5), good.clone() + ",\"x\":1}", true),
        ("no authenticator data", ad(0, 0), good.clone(), false),
        ("up to the flags", ad(33, 1), good.clone(), false),
        ("one byte short", ad(36, 1), good.clone(), false),
        ("user verified and not present", ad(37, 4), good.clone(), false),
        ("another text", ad(37, 1), full(&other), false),
        ("a longer text", ad(37, 1), full(&(t.clone() + "AA")), false),
        ("padded", ad(37, 1), full(&(t.clone() + "=")), false),
        ("cut before the quote", ad(37, 1), good[..good.len() - 1].into(), false),
        ("a registration", ad(37, 1), good.replace("webauthn.get", "webauthn.create"), false),
        ("another type of the same length", ad(37, 1), good.replace("webauthn.get", "webauthn.set"), false),
        ("a space first", ad(37, 1), format!(" {good}"), false),
        ("no client data", ad(37, 1), String::new(), false),
    ];
    for (name, ad, cd, ok) in cases {
        let a = A { f: [&honest.f[..front], &pass_auth(&k, 0, &ad, cd.as_bytes())].concat(), ch: honest.ch.clone() };
        let r = w.run(&maria, &[a], D());
        if ok { r.unwrap_or_else(|e| panic!("{name}: {e}")); w.set(b.key(), b.value()); } else {
            let e = r.expect_err(name);
            assert!(e.contains("error code 43 "), "{name}: {e}");
        }
    }
    // a stranger's good signature, with the hash of the owner's key put in
    for (mine, owner) in [
        (pass_auth(&pkey(7), 0, &ad(37, 1), good.as_bytes()), h(&[&ppub(&k)])[..20].to_vec()),
        (auth(&Who::Key(&key(8), 0), |_| text("transfer", &b, &[("to", hx(&to))], 0, &me)), pkh(&key(6)).to_vec()),
    ] {
        let mut forged = mine;
        forged[9..29].copy_from_slice(&owner);
        let r = w.run(&maria, &[A { f: [&honest.f[..front], &forged].concat(), ch: honest.ch.clone() }], D());
        refused(r, 37);
    }
}

#[test]
fn an_event_has_a_cap_and_data_and_an_uncommitted_mint_is_blank() {
    let mut w = W::new();
    let ana = w.ana.clone();
    for (max, len, code) in [(0, 2, 23), (1, 0, 31), (1, 65537, 31), (1, 1, 0), (u32::MAX, 65536, 0)] {
        let (a, _) = w.create(&ana, 1 + (len % 7) as u8, &CLOSED, max, &vec![b'x'; len]);
        let r = w.run(&ana, &[a], D());
        if code == 0 { r.expect("an event"); } else { refused(r, code) }
    }
    let e = w.event(T { flags: 1, ..CLOSED }, 5);
    let mut a = w.mint_to(&e, hash(&ana), 0);
    let content = a.f.len() - 5 - 32;
    a.f[content..content + 32].copy_from_slice(&[9; 32]);
    a.ch[1].1 = B { id: e.id, n: 1, content: [9; 32], seq: 0, owner: hash(&ana), flags: 0, royalty: 0, listing: ZERO }.value();
    refused(w.run(&ana, &[a], D()), 34);
    let a = w.mint_to(&e, hash(&ana), 0);
    w.run(&ana, &[a], D()).expect("blank");
}

#[test]
fn a_proof_of_nothing_but_leaves_is_refused_by_name() {
    for n in [2, 1000, 120_000, 400_000] {
        let mut w = W::new();
        let ana = w.ana.clone();
        let (a, e) = w.create(&ana, 1, &CLOSED, 5, b"{}");
        let r = w.send(&ana, ZERO, e.value(), [&[1, 0][..], &a.f, &vec![0x4c; n]].concat(), &D());
        refused2(r, 30, 21);
    }
}
