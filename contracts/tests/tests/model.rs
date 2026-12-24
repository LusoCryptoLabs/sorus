//! Random histories against a model of the rules. The model keeps plain records and decides from
//! SPEC.md whether each step is allowed; the scripts must agree on every step, and on the
//! state that follows. MODEL_SEEDS and MODEL_STEPS set the length of the run.
mod common;
use common::*;

struct Rng(u64);
impl Rng {
    fn next(&mut self) -> u64 {
        self.0 ^= self.0 << 13;
        self.0 ^= self.0 >> 7;
        self.0 ^= self.0 << 17;
        self.0
    }
    fn below(&mut self, n: usize) -> usize {
        (self.next() % n as u64) as usize
    }
    fn one_in(&mut self, n: usize) -> bool {
        self.below(n) == 0
    }
}
#[derive(Clone)]
struct Rec {
    b: B,
    ev: usize,
    alive: bool,
    sale: Option<Sale>,
}

#[test]
fn the_scripts_agree_with_the_model() {
    let get = |v: &str, d: u64| std::env::var(v).ok().and_then(|s| s.parse().ok()).unwrap_or(d);
    let (seeds, steps) = (get("MODEL_SEEDS", 12), get("MODEL_STEPS", 60));
    let (mut yes, mut no) = (0, 0);
    for seed in 1..=seeds {
        let mut g = Rng(seed.wrapping_mul(0x9e37_79b9_7f4a_7c15) | 1);
        let mut w = W::new();
        let people = [w.org.clone(), w.ana.clone(), w.joao.clone(), w.maria.clone()];
        let ks = [key(1), key(2)];
        let ps = [pkey(3)];
        // 0..4 people, 4..6 keys, 6 a passkey
        let id = |i: usize| match i { 0..=3 => hash(&people[i]), 4 | 5 => key_owner(&ks[i - 4]), _ => pass_owner(&ps[0]) };
        let tok = w.token(1);
        let mut evs: Vec<Ev> = vec![];
        for t in [T { flags: 28, royalty: 700, ..CLOSED }, T { flags: 14, ..CLOSED }, T { flags: 17, price: 70 * CKB as u128, ..CLOSED }, T { royalty: 40, ..CLOSED }] {
            let salt = evs.len() as u8;
            let (a, e) = w.create(&people[salt as usize], salt, &t, 6, b"{}");
            w.run(&people[salt as usize], &[a], Opt::default()).expect("create");
            evs.push(e);
        }
        // who organizes and who else issues, by index; an event starts with its creator alone
        let mut org = [0usize, 1, 2, 3];
        let mut issuer: [Option<usize>; 4] = [None; 4];
        let mut gone = [false; 4];
        let mut recs: Vec<Rec> = vec![];
        let mut now = 1000u64;
        for step in 0..steps {
            now += g.below(50) as u64;
            let actor_i = g.below(4);
            let actor = people[actor_i].clone();
            let mut o = Opt { born: Some(now), ..Opt::default() };
            let kind = g.below(14);
            let what = format!("seed {seed} step {step} kind {kind} actor {actor_i}");
            if recs.is_empty() || kind == 0 {
                // issue, sometimes by the wrong person
                let i = g.below(4);
                let to = g.below(7);
                let e = &evs[i];
                let a = w.issue(e, &[id(to)]);
                let allowed = (actor_i == org[i] || issuer[i] == Some(actor_i)) && e.issued < e.max && !gone[i];
                let r = w.run(&actor, &[a], o);
                assert_eq!(r.is_ok(), allowed, "{what} issue: {r:?}");
                if allowed {
                    evs[i].issued += 1;
                    let e = &evs[i];
                    recs.push(Rec { b: B { id: e.id, n: e.issued, content: [e.issued as u8; 32], seq: 0, owner: id(to), flags: e.t.flags & 30, royalty: e.t.royalty, listing: ZERO }, ev: i, alive: true, sale: None });
                }
                if allowed { yes += 1 } else { no += 1 }
                continue;
            }
            if kind == 9 {
                // open mint, or an event that leaves
                if g.one_in(12) {
                    let i = g.below(4);
                    let a = w.export_event(&evs[i], [8; 32]);
                    let allowed = actor_i == org[i] && !gone[i];
                    let r = w.run(&actor, &[a], o);
                    assert_eq!(r.is_ok(), allowed, "{what} export event: {r:?}");
                    if allowed { gone[i] = true; evs[i].gone = [8; 32]; yes += 1 } else { no += 1 }
                    continue;
                }
                let e = evs[2].clone();
                let paid = 70 * CKB - g.below(2) as u64;
                o.outs = vec![plain(paid, &people[org[2]])];
                let to = id(g.below(7));
                let a = w.mint_to(&e, to, 1);
                let allowed = e.issued < e.max && !gone[2] && paid == 70 * CKB;
                let r = w.run(&actor, &[a], o);
                assert_eq!(r.is_ok(), allowed, "{what} mint: {r:?}");
                if allowed {
                    evs[2].issued += 1;
                    recs.push(Rec { b: B { id: e.id, n: e.issued + 1, content: ZERO, seq: 0, owner: to, flags: 16, royalty: 0, listing: ZERO }, ev: 2, alive: true, sale: None });
                    yes += 1
                } else { no += 1 }
                continue;
            }
            if kind == 10 {
                // an event changes hands, or its issuer changes
                let i = g.below(4);
                let (to, second) = (if g.one_in(3) { org[i] } else { g.below(4) }, if g.one_in(2) { Some(g.below(4)) } else { None });
                let a = w.hand_over(&evs[i], id(to), second.map(|x| id(x)).unwrap_or(ZERO), 1);
                let paid = !g.one_in(6);
                if paid { o.outs = vec![plain(61 * CKB, &people[to])] }
                let allowed = actor_i == org[i] && (to != org[i] || second != issuer[i]) && (paid || to == org[i]);
                let r = w.run(&actor, &[a.0], o);
                assert_eq!(r.is_ok(), allowed, "{what} hand over: {r:?}");
                if allowed { evs[i] = a.1; org[i] = to; issuer[i] = second; yes += 1 } else { no += 1 }
                continue;
            }
            let k = g.below(recs.len());
            let rec = recs[k].clone();
            // who signs: usually the owner
            if kind >= 11 {
                // the organizer revokes or amends; now and then someone else tries
                let e = evs[rec.ev].clone();
                let who = if g.one_in(5) { actor_i } else { org[rec.ev] };
                let has = |f: u8| rec.b.flags & f != 0;
                let (allowed, a, next) = if g.one_in(5) {
                    (has(4), w.revoke(&rec.b, &e), None)
                } else {
                    let to = if g.one_in(3) { rec.b.owner } else { id(g.below(7)) };
                    let content = if g.one_in(2) { rec.b.content } else { [g.below(256) as u8; 32] };
                    let (moves, changes) = (to != rec.b.owner, content != rec.b.content);
                    let (a, n) = w.amend(&rec.b, to, content, &e);
                    ((moves || changes) && (!moves || has(8)) && (!changes || has(16)), a, Some(n))
                };
                let allowed = allowed && rec.alive && who == org[rec.ev];
                let r = w.run(&people[who].clone(), &[a], o);
                assert_eq!(r.is_ok(), allowed, "{what} power by {who}: {r:?}");
                if allowed {
                    recs[k].sale = None;
                    match next { Some(n) => recs[k].b = n, None => recs[k].alive = false }
                    yes += 1
                } else { no += 1 }
                continue;
            }
            let owner_i = (0..7).find(|i| id(*i) == rec.b.owner).unwrap();
            let signer = if g.one_in(5) { g.below(7) } else { owner_i };
            let until = if g.one_in(3) { now - 20 + g.below(40) as u64 } else { 0 };
            let in_time = signer < 4 || until == 0 || now < until;
            let speaks = |s: usize| if s < 4 { hash(&actor) } else { id(s) };
            let who = |s: usize| match s { 0..=3 => Who::Actor, 4 | 5 => Who::Key(&ks[s - 4], until), _ => Who::Pass(&ps[0], until) };
            let is_owner = speaks(signer) == rec.b.owner;
            let saved = recs.clone();
            let free = rec.b.flags & 2 == 0;
            let (mut allowed, a) = match kind {
                1 | 2 => {
                    let to = id(g.below(7));
                    let r = (rec.alive && is_owner && in_time && free, w.transfer(&rec.b, to, &who(signer)));
                    if r.0 { recs[k].b = rec.b.to(to); recs[k].sale = None }
                    r
                }
                3 | 4 => {
                    let price = 100 * CKB as u128;
                    let mut s = Sale::fixed(id(g.below(4)), price);
                    if g.one_in(3) { s.only = hash(&people[g.below(4)]) }
                    if g.one_in(3) { s = Sale { start: 200 * CKB as u128, end: price, t0: now, t1: now + 60, ..s } }
                    if g.one_in(4) { s.currency = hash(&tok) }
                    let r = (rec.alive && is_owner && in_time && free, w.list(&rec.b, &s, &who(signer)));
                    if r.0 { recs[k].b = rec.b.to(rec.b.owner).at(&s); recs[k].sale = Some(s) }
                    r
                }
                5 => {
                    // buy what is listed; a listing that is not there is made up
                    let s = rec.sale.clone().unwrap_or(Sale::fixed(id(1), 100 * CKB as u128));
                    let t = now - 5;
                    let price = if s.end == s.start || t <= s.t0 { s.start } else if t >= s.t1 { s.end } else { s.start - (s.start - s.end) * (t - s.t0) as u128 / (s.t1 - s.t0) as u128 };
                    let part = price * rec.b.royalty as u128 / 10_000;
                    let short = g.one_in(5) as u128;
                    let to = if g.one_in(3) { id(g.below(7)) } else { hash(&actor) };
                    let payee = people.iter().find(|p| hash(p) == s.pay_to).unwrap().clone();
                    let e = evs[rec.ev].clone();
                    let mut out = |to: &ckb_testtool::ckb_types::packed::Script, amount: u128| {
                        use ckb_testtool::ckb_types::{bytes::Bytes, packed::*, prelude::*};
                        o.outs.push(if s.currency == ZERO { plain(amount as u64, to) } else { (CellOutput::new_builder().capacity((150 * CKB).pack()).lock(to.clone()).type_(Some(tok.clone()).pack()).build(), Bytes::from(amount.to_le_bytes().to_vec())) });
                    };
                    out(&payee, price - part - short);
                    if part > 0 { out(&people[org[rec.ev]], part) }
                    o.headers = vec![t];
                    let r = (rec.alive && free && rec.sale.is_some() && short == 0 && (s.only == ZERO || s.only == to), w.fill_to(&rec.b, &s, to, 0, 1, if rec.b.royalty > 0 { Some((&e, 2)) } else { None }));
                    if r.0 { recs[k].b = rec.b.to(to); recs[k].sale = None }
                    r
                }
                6 => {
                    let r = (rec.alive && is_owner && in_time, w.unlist(&rec.b, &who(signer)));
                    if r.0 { recs[k].b = rec.b.to(rec.b.owner); recs[k].sale = None }
                    r
                }
                7 => {
                    if !g.one_in(4) { continue }
                    let r = if g.one_in(2) { (rec.alive && is_owner && in_time, w.burn(&rec.b, &who(signer))) } else { (rec.alive && is_owner && in_time, w.export(&rec.b, [9; 32], &who(signer))) };
                    if r.0 { recs[k].alive = false; recs[k].sale = None }
                    r
                }
                _ => {
                    let j = g.below(recs.len());
                    if j == k { continue }
                    let other = recs[j].clone();
                    let oi = (0..7).find(|i| id(*i) == other.b.owner).unwrap();
                    let ok = rec.alive && other.alive && is_owner && speaks(oi) == other.b.owner && in_time && (oi < 4 || until == 0 || now < until) && free && other.b.flags & 2 == 0;
                    let a = w.swap(&rec.b, &other.b, &who(signer), &who(oi));
                    if ok {
                        recs[k].b = rec.b.to(other.b.owner);
                        recs[j].b = other.b.to(rec.b.owner);
                        recs[k].sale = None;
                        recs[j].sale = None;
                    }
                    (ok, a)
                }
            };
            // now and then the bytes name another seq than the badge's
            let mut a = a;
            if allowed && g.one_in(15) {
                let at = 1 + 32 + 4 + 32;
                a.f[at] ^= 1;
                allowed = false;
                recs = saved;
            }
            let r = w.run(&actor, &[a], o);
            assert_eq!(r.is_ok(), allowed, "{what} signer {signer} until {until} now {now}: {r:?}");
            if allowed { yes += 1 } else { no += 1 }
            // the tree is what the records say
            for r in recs.iter().filter(|r| r.alive) {
                assert_eq!(w.get(&r.b.key()), r.b.value(), "{what}: badge");
            }
        }
    }
    println!("{seeds} histories of {steps} steps: {yes} allowed, {no} refused, no disagreement");
    assert!(yes > no / 8 && no > yes / 8);
}
