//! The public test vectors (../../vectors/shard-v3.json), checked from this side: the hashes and
//! texts are recomputed here from SPEC.md, the signatures are verified with other libraries, and
//! every transaction runs against both scripts in CKB-VM. The file is written by
//! devnet/shard/vectors.mjs with separate code. The signed texts name the shard by its type hash, so
//! the transactions run on the reference binaries in bin/final, whatever this tree builds.

use blake2b_ref::Blake2bBuilder;
use ckb_testtool::builtin::ALWAYS_SUCCESS;
use ckb_testtool::ckb_crypto::secp::{Message, Signature};
use ckb_testtool::ckb_types::core::{HeaderBuilder, ScriptHashType, TransactionBuilder};
use ckb_testtool::ckb_types::{bytes::Bytes, packed::*, prelude::*};
use ckb_testtool::context::Context;
use serde_json::Value;

const MAX_CYCLES: u64 = 70_000_000;

fn vectors() -> Value {
    serde_json::from_slice(&std::fs::read("../../vectors/shard-v3.json").expect("vectors file")).unwrap()
}
fn unhex(v: &Value) -> Vec<u8> {
    let s = v.as_str().expect("a hex string").strip_prefix("0x").expect("0x");
    (0..s.len()).step_by(2).map(|i| u8::from_str_radix(&s[i..i + 2], 16).unwrap()).collect()
}
fn h32(v: &Value) -> [u8; 32] {
    unhex(v).try_into().expect("32 bytes")
}
fn num(v: &Value) -> u64 {
    match v {
        Value::String(s) => match s.strip_prefix("0x") {
            Some(x) => u64::from_str_radix(x, 16).unwrap(),
            None => s.parse().unwrap(),
        },
        _ => v.as_u64().expect("a number"),
    }
}
fn h(parts: &[&[u8]]) -> [u8; 32] {
    let mut o = [0u8; 32];
    let mut b = Blake2bBuilder::new(32).personal(b"ckb-default-hash").build();
    for p in parts {
        b.update(p);
    }
    b.finalize(&mut o);
    o
}
fn sha256(parts: &[&[u8]]) -> [u8; 32] {
    use sha2::{Digest, Sha256};
    let mut s = Sha256::new();
    for p in parts {
        s.update(p);
    }
    s.finalize().into()
}
fn u128le(v: &Value) -> [u8; 16] {
    v.as_str().unwrap().parse::<u128>().unwrap().to_le_bytes()
}
fn rules(r: &Value) -> Vec<u8> {
    let royalty = (num(&r["royalty"]) as u16).to_le_bytes();
    vec![num(&r["flags"]) as u8, royalty[0], royalty[1]]
}
fn terms(t: &Value) -> Vec<u8> {
    [rules(t), u128le(&t["price"]).to_vec(), h32(&t["currency"]).to_vec(), h32(&t["dna_root"]).to_vec()].concat()
}
fn u32le(v: &Value) -> [u8; 4] {
    (num(v) as u32).to_le_bytes()
}
fn hx(b: &[u8; 32]) -> String {
    let f = |x: &[u8]| x.iter().map(|v| format!("{v:02x}")).collect::<String>();
    format!("{} {}", f(&b[..16]), f(&b[16..]))
}
fn b64url(b: &[u8]) -> String {
    const A: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
    let mut out = String::new();
    for c in b.chunks(3) {
        let n = (c[0] as u32) << 16 | (*c.get(1).unwrap_or(&0) as u32) << 8 | *c.get(2).unwrap_or(&0) as u32;
        for k in 0..=c.len() {
            out.push(A[(n >> (18 - 6 * k) & 63) as usize] as char);
        }
    }
    out
}
fn script(v: &Value) -> Script {
    let ht = match v["hash_type"].as_str().unwrap() {
        "data1" => ScriptHashType::Data1,
        "data2" => ScriptHashType::Data2,
        other => panic!("hash type {other}"),
    };
    Script::new_builder().code_hash(h32(&v["code_hash"]).pack()).hash_type(ht.into()).args(Bytes::from(unhex(&v["args"])).pack()).build()
}

#[test]
fn tree_keys_and_values() {
    let v = vectors();
    let t = &v["tree"];
    for k in t["keys"].as_array().unwrap() {
        let id = h32(&k["event_id"]);
        let got = match k["entry"].as_str().unwrap() {
            "event" => h(&[&[1], &id]),
            "badge" => h(&[&[2], &id, &u32le(&k["number"])]),
            other => panic!("{other}"),
        };
        assert_eq!(got, h32(&k["key"]), "{k}");
    }
    for i in t["ids"].as_array().unwrap() {
        let got = match i["how"].as_str().unwrap() {
            "created" => h(&[b"e", &h32(&i["organizer"]), &h32(&i["salt"])]),
            _ => h(&[b"i", &h32(&i["from"]), &h32(&i["old_id"])]),
        };
        assert_eq!(got, h32(&i["id"]), "{i}");
    }
    for e in t["values"].as_array().unwrap() {
        let ev = |e: &Value| [h32(&e["organizer"]).to_vec(), h32(&e["issuer"]).to_vec(), h32(&e["from"]).to_vec(), u32le(&e["max"]).to_vec(), u32le(&e["issued"]).to_vec(), h32(&e["meta"]).to_vec(), terms(&e["terms"])].concat();
        let got = match e["entry"].as_str().unwrap() {
            "event" => h(&[&ev(e)]),
            "exported event" => h(&[b"X", &h32(&e["dest"]), &ev(e)]),
            "badge" => h(&[&h32(&e["owner"]), &h32(&e["content"]), &u32le(&e["seq"]), &rules(&e["rules"]), &h32(&e["listing"])]),
            "burned badge" => [0xff; 32],
            "revoked badge" => [0xfe; 32],
            "exported badge" => h(&[b"x", &h32(&e["dest"]), &h32(&e["owner"]), &h32(&e["content"]), &rules(&e["rules"])]),
            "sale" => h(&[
                &h32(&e["pay_to"]), &h32(&e["only"]), &h32(&e["currency"]), &u128le(&e["start"]), &u128le(&e["end"]),
                &num(&e["t0"]).to_le_bytes(), &num(&e["t1"]).to_le_bytes(),
            ]),
            other => panic!("{other}"),
        };
        assert_eq!(got, h32(&e["value"]), "{e}");
    }
    for p in t["prices"].as_array().unwrap() {
        let big = |k: &str| p[k].as_str().unwrap().parse::<u128>().unwrap();
        let (t0, t1, at) = (num(&p["t0"]) as u128, num(&p["t1"]) as u128, num(&p["time"]) as u128);
        let gone = at.clamp(t0, t1) - t0;
        assert_eq!(big("start") - (big("start") - big("end")) * gone / (t1 - t0), big("price"), "{p}");
    }
    for o in t["owners"].as_array().unwrap() {
        let kh = &h(&[&unhex(&o["public_key"])])[..20];
        assert_eq!(kh, &unhex(&o["key_hash"])[..], "{o}");
        assert_eq!(h(&[b"k", &[num(&o["alg"]) as u8], kh]), h32(&o["owner"]), "{o}");
    }
    // every content is proven by its hashes, and by no other number's
    let c = &t["commitment"];
    let root = h32(&c["root"]);
    let climb = |n: u32, content: &[u8; 32], proof: &Value| {
        let (mut cur, mut pos) = (h(&[&[0], &n.to_le_bytes(), content]), n - 1);
        for p in proof.as_array().unwrap() {
            let p = h32(p);
            cur = if pos % 2 == 0 { h(&[&[1], &cur, &p]) } else { h(&[&[1], &p, &cur]) };
            pos /= 2;
        }
        cur
    };
    let contents = c["contents"].as_array().unwrap();
    for (i, content) in contents.iter().enumerate() {
        assert_eq!(climb(i as u32 + 1, &h32(content), &c["proofs"][i]), root);
        assert_ne!(climb(i as u32 + 1, &h32(&contents[(i + 1) % contents.len()]), &c["proofs"][i]), root);
    }
}

/// The signed text, written from the specification.
fn text_of(t: &Value) -> String {
    let mut s = format!("CKB badge shard\naction: {}\nnumber: {}\nseq: {}", t["action"].as_str().unwrap(), num(&t["number"]), num(&t["seq"]));
    for l in t["lines"].as_array().unwrap() {
        s += &format!("\n{}: {}", l[0].as_str().unwrap(), l[1].as_str().unwrap());
    }
    let until = if num(&t["until"]) == 0 { "no limit".to_string() } else { num(&t["until"]).to_string() };
    s + &format!("\nsend before: {until}\nevent: {}\nshard: {}", hx(&h32(&t["event_id"])), hx(&h32(&t["shard"])))
}

#[test]
fn signed_texts() {
    let v = vectors();
    for t in v["texts"].as_array().unwrap() {
        assert_eq!(text_of(t), t["text"].as_str().unwrap());
    }
}

#[test]
fn signatures_verify_outside_the_scripts() {
    use p256::ecdsa::{signature::hazmat::PrehashVerifier, Signature as P256Sig, VerifyingKey};
    let v = vectors();
    let sigs = v["signatures"].as_array().unwrap();
    assert!(sigs.iter().any(|s| num(&s["alg"]) == 0) && sigs.iter().any(|s| num(&s["alg"]) == 1));
    for s in sigs {
        let text = s["text"].as_str().unwrap().as_bytes();
        let public = unhex(&s["public_key"]);
        assert_eq!(&h(&[&public])[..20], &unhex(&s["key_hash"])[..]);
        if num(&s["alg"]) == 0 {
            let digest = h(&[b"Nervos Message:", text]);
            assert_eq!(digest, h32(&s["digest"]));
            let recovered = Signature::from_slice(&unhex(&s["signature"])).unwrap().recover(&Message::from_slice(&digest).unwrap()).unwrap();
            assert_eq!(recovered.serialize(), public, "{}", s["text"]);
        } else {
            let (ad, cd) = (unhex(&s["authenticator_data"]), s["client_data"].as_str().unwrap().as_bytes());
            let digest = sha256(&[&ad, &sha256(&[cd])]);
            assert_eq!(digest, h32(&s["digest"]));
            assert!(std::str::from_utf8(cd).unwrap().contains(&format!("\"challenge\":\"{}\"", b64url(text))), "{}", s["text"]);
            let key = VerifyingKey::from_sec1_bytes(&[&[4u8][..], &public].concat()).unwrap();
            key.verify_prehash(&digest, &P256Sig::from_slice(&unhex(&s["signature"])).unwrap()).expect("P-256 signature");
        }
    }
}

/// Runs one transaction vector on the reference binaries.
fn run(v: &Value, t: &Value) -> Result<u64, String> {
    let mut ctx = Context::default();
    let read = |p: &str| -> Bytes { std::fs::read(p).unwrap_or_else(|_| panic!("missing {p}")).into() };
    let mut deps = vec![ctx.deploy_cell(read("../../bin/final/badge-shard")), ctx.deploy_cell(read("../../bin/final/badge-guard"))];
    deps.push(ctx.deploy_cell(ALWAYS_SUCCESS.clone()));
    deps.push(ctx.deploy_cell(read("deps/ckb-auth.bin")));
    deps.push(ctx.deploy_cell(read("deps/auth_libecc.bin")));
    let (main, other, lock) = (script(&v["scripts"]["type"]), script(&v["scripts"]["other_type"]), script(&v["scripts"]["guard"]));
    assert_eq!(main.calc_script_hash().as_slice(), &h32(&v["scripts"]["shard_type_hash"]));
    assert_eq!(other.calc_script_hash().as_slice(), &h32(&v["scripts"]["other_type_hash"]));
    let of = |name: &Value| if name == "main" { main.clone() } else { other.clone() };
    let ty = of(&t["shard"]);
    let data = |root: &Value, heat: u8| Bytes::from([vec![3u8], h32(root).to_vec(), vec![heat]].concat());
    let cell = |cap: u64, ty: &Script| CellOutput::new_builder().capacity(cap.pack()).lock(lock.clone()).type_(Some(ty.clone()).pack()).build();
    let (si, so) = (&t["shard_in"], &t["shard_out"]);
    let shard = ctx.create_cell(cell(num(&si["capacity"]), &ty), data(&si["root"], num(&si["heat"]) as u8));
    let actor = CellOutput::new_builder().capacity(100_000_000_000_000u64.pack()).lock(script(&t["actor"])).build();
    let actor = ctx.create_cell(actor, Bytes::new());
    let since = match num(&si["rested_blocks"]) {
        0 => 0u64,
        n => 0x80 << 56 | n,
    };
    let mut tx = TransactionBuilder::default()
        .input(CellInput::new_builder().previous_output(shard.clone()).since(since.pack()).build())
        .input(CellInput::new_builder().previous_output(actor).build())
        .output(cell(num(&so["capacity"]), &ty))
        .output_data(data(&so["root"], num(&so["heat"]) as u8).pack());
    for o in t["outputs"].as_array().unwrap() {
        let ty = if o["type"].is_null() { None } else { Some(script(&o["type"])) };
        let d = if o["data"].is_null() { vec![] } else { unhex(&o["data"]) };
        tx = tx.output(CellOutput::new_builder().capacity(num(&o["capacity"]).pack()).lock(script(&o["lock"])).type_(ty.pack()).build()).output_data(Bytes::from(d).pack());
    }
    let header = |seconds: u64, n: u64| HeaderBuilder::default().timestamp((seconds * 1000).pack()).number(n.pack()).build();
    for (i, s) in t["header_deps"].as_array().unwrap().iter().enumerate() {
        let hd = header(num(s), 1000 + i as u64);
        ctx.insert_header(hd.clone());
        tx = tx.header_dep(hd.hash());
    }
    let block = header(num(&si["block_time"]), 1);
    ctx.insert_header(block.clone());
    ctx.link_cell_with_block(shard, block.hash(), 0);
    if si["block_in_header_deps"] == true {
        tx = tx.header_dep(block.hash());
    }
    if !t["source"].is_null() {
        deps.push(ctx.create_cell(cell(30_000_000_000, &of(&t["source"]["shard"])), data(&t["source"]["root"], 1)));
    }
    let wa = WitnessArgs::new_builder().output_type(Some(Bytes::from(unhex(&t["output_type"]))).pack()).build();
    tx = tx.witness(wa.as_bytes().pack());
    for dep in deps {
        tx = tx.cell_dep(CellDep::new_builder().out_point(dep).build());
    }
    ctx.verify_tx(&tx.build(), MAX_CYCLES).map_err(|e| format!("{e}"))
}

#[test]
fn transactions_against_both_scripts() {
    let v = vectors();
    let txs = v["transactions"].as_array().unwrap();
    let (mut ok, mut refused) = (0, 0);
    for t in txs {
        let name = t["name"].as_str().unwrap();
        let r = run(&v, t);
        match &t["expect"] {
            Value::String(s) if s == "ok" => {
                r.unwrap_or_else(|e| panic!("{name}: should pass, got {e}"));
                ok += 1;
            }
            code => {
                let e = r.expect_err(&format!("{name}: should be refused"));
                assert!(e.contains(&format!("error code {} ", num(code))), "{name}: expected code {code}, got {e}");
                refused += 1;
            }
        }
    }
    assert!(ok >= 30 && refused >= 30, "{ok} accepted, {refused} refused");
    println!("{ok} accepted, {refused} refused");
}

/// The states chain: each accepted transaction of a shard starts from the root the previous one
/// left. Those marked standalone have a tree of their own.
#[test]
fn accepted_transactions_form_one_history_per_shard() {
    let v = vectors();
    let mut roots = std::collections::HashMap::new();
    for t in v["transactions"].as_array().unwrap().iter().filter(|t| t["standalone"].is_null()) {
        let root = roots.entry(t["shard"].as_str().unwrap()).or_insert([0u8; 32]);
        assert_eq!(h32(&t["shard_in"]["root"]), *root, "{}", t["name"]);
        if t["expect"] == "ok" {
            *root = h32(&t["shard_out"]["root"]);
        }
    }
    assert_eq!(roots.len(), 2);
}

/// Control: an accepted vector with one byte of its payload changed is refused, so "ok" above
/// is the scripts' verdict on these exact bytes.
#[test]
fn a_changed_byte_turns_an_accepted_vector_into_a_refusal() {
    let v = vectors();
    let mut n = 0;
    for t in v["transactions"].as_array().unwrap().iter().filter(|t| t["expect"] == "ok") {
        let mut t = t.clone();
        let mut p = unhex(&t["output_type"]);
        p[40] ^= 1;
        t["output_type"] = Value::String(format!("0x{}", p.iter().map(|b| format!("{b:02x}")).collect::<String>()));
        run(&v, &t).expect_err(t["name"].as_str().unwrap());
        n += 1;
    }
    assert!(n >= 30);
}
