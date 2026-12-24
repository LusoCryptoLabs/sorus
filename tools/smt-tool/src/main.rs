use blake2b_ref::{Blake2b, Blake2bBuilder};
use sparse_merkle_tree::{default_store::DefaultStore, traits::Hasher, SparseMerkleTree, H256};
use std::io::BufRead;

struct Hh(Blake2b);
impl Default for Hh {
    fn default() -> Self {
        Hh(Blake2bBuilder::new(32).personal(b"ckb-default-hash").build())
    }
}
impl Hasher for Hh {
    fn write_h256(&mut self, h: &H256) {
        self.0.update(h.as_slice());
    }
    fn write_byte(&mut self, b: u8) {
        self.0.update(&[b]);
    }
    fn finish(self) -> H256 {
        let mut o = [0u8; 32];
        self.0.finalize(&mut o);
        o.into()
    }
}

fn unhex(s: &str) -> Vec<u8> {
    let s = s.trim_start_matches("0x");
    (0..s.len()).step_by(2).map(|i| u8::from_str_radix(&s[i..i + 2], 16).expect("hex")).collect()
}
fn h256(s: &str) -> H256 {
    let v = unhex(s);
    assert_eq!(v.len(), 32, "32 bytes expected");
    let mut o = [0u8; 32];
    o.copy_from_slice(&v);
    o.into()
}
fn hex(b: &[u8]) -> String {
    let mut s = String::from("0x");
    for x in b {
        s.push_str(&format!("{x:02x}"));
    }
    s
}

fn main() {
    let mut smt: SparseMerkleTree<Hh, H256, DefaultStore<H256>> = Default::default();
    for line in std::io::stdin().lock().lines() {
        let line = line.expect("stdin");
        let mut p = line.split_whitespace();
        match p.next() {
            Some("set") => {
                smt.update(h256(p.next().expect("key")), h256(p.next().expect("value"))).expect("update");
            }
            Some("prove") => {
                let keys: Vec<H256> = p.map(h256).collect();
                let proof = smt.merkle_proof(keys.clone()).expect("proof").compile(keys).expect("compile");
                println!("proof {}", hex(&proof.0));
            }
            Some("root") => println!("root {}", hex(smt.root().as_slice())),
            // verify <root> <proof> <key> <value> [<key> <value>...]: no tree needed
            Some("verify") => {
                let root = h256(p.next().expect("root"));
                let proof = sparse_merkle_tree::CompiledMerkleProof(unhex(p.next().expect("proof")));
                let rest: Vec<&str> = p.collect();
                let leaves: Vec<(H256, H256)> = rest.chunks(2).map(|c| (h256(c[0]), h256(c[1]))).collect();
                println!("verify {}", matches!(proof.verify::<Hh>(&root, leaves), Ok(true)));
            }
            Some(other) => panic!("unknown command {other}"),
            None => {}
        }
    }
}
