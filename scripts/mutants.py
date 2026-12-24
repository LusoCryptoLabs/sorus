"""Turn off each rule of the scripts, one at a time, and check that a test notices.
Each script is judged alone, with a stand-in for the other, by the whole suite. Works on copies (MUT_DIR); MUT_PART=0/4 takes every fourth.
Run on Linux, from the repo root: python3 scripts/mutants.py [type|guard] [pattern for the names]"""
import os, pathlib, re, shutil, subprocess, sys

ROOT = pathlib.Path.cwd()
WORK = pathlib.Path(os.environ.get("MUT_DIR", "/root/badge-mut"))
CARGO = shutil.which("cargo") or "/root/.cargo/bin/cargo"
T = "target/riscv64imac-unknown-none-elf/release/"
TYPE = [
 ("flags above 31", "if flags & !(ALL_FLAGS ^ OPEN) != 0 || royalty", "if royalty"),
 ("price below 2^96", "price >= PRICE_LIMIT || (!open", "(!open"),
 ("closed has no price", "(!open && price != 0) || ", ""),
 ("no price, no currency", " || (price == 0 && currency != ZERO) {", " {"),
 ("royalty cap", " || royalty > MAX_ROYALTY", ""),
 ("bound has no royalty", " || (rules.has(BOUND) && royalty != 0) {", " {"),
 ("the terms' flags reach the badge", "rules_ok(flags & !OPEN, royalty)?", "rules_ok(0, royalty)?"),
 ("mutable has no committed contents", "if rules.has(MUTABLE) && dna_root != ZERO {", "if false {"),
 ("bound badge stays", "if self.rules.has(BOUND) {", "if false {"),
 ("rules are in the value", "h(&[owner, content, &seq.to_le_bytes(), &rules.bytes(), listing])", "h(&[owner, content, &seq.to_le_bytes(), &[0, 0, 0], listing])"),
 ("the listing is in the value", "&rules.bytes(), listing])", "&rules.bytes()])"),
 ("a listing is the whole sale", "h(&[self.raw])", "h(&[&self.raw[..96]])"),
 ("a move clears the listing", "Ok(vec![b.moved(&owner, &old_listing, &to, &ZERO)?])", "Ok(vec![b.moved(&owner, &old_listing, &to, &old_listing)?])"),
 ("an unlist clears the listing", "Ok(vec![b.moved(&owner, &old_listing, &owner, &ZERO)?])", "Ok(vec![b.moved(&owner, &old_listing, &owner, &old_listing)?])"),
 ("a sale clears the listing", "&sale.listing(), &to, &ZERO)?", "&sale.listing(), &to, &sale.listing())?"),
 ("a fill is of that listing", "b.moved(&seller, &sale.listing(), &to, &ZERO)?", "b.moved(&seller, &ZERO, &to, &ZERO)?"),
 ("siblings of the shard's proof", "    siblings_ok(proof, changes.len())?;\n", ""),
 ("siblings of a source's proof", "    siblings_ok(proof, 1).map_err(|_| Error::BadSource)?;\n", ""),
 ("a proof has one L for a key", "left = left.checked_sub(1).ok_or(Error::BadProof)?;", ""),
 ("a sibling's count is not zero", "if count == 0 || count > at {", "if count > at {"),
 ("a sibling's count is below its height", "if count == 0 || count > at {", "if count == 0 {"),
 ("no zero bit at or above the height", "(i >= at || i < at - count)", "(i < at - count)"),
 ("no zero bit below the count", "(i >= at || i < at - count)", "(i >= at)"),
 ("a commitment has the event's depth", "    if plen != depth {", "    if (depth == 0) != (plen == 0) {"),
 ("no hashes without a commitment", "    if plen != depth {", "    if depth != 0 && plen != depth {"),
 ("payment index goes up", "if last.map(|l| i <= l).unwrap_or(false) {", "if false {"),
 ("payment to the payee", "!= *to {\n        return Err(Error::BadPayment);", "!= *to && false {\n        return Err(Error::BadPayment);"),
 ("ckb payment has no data", "None if *currency == ZERO && len == 0", "None if *currency == ZERO"),
 ("ckb is not a token", "None if *currency == ZERO && len == 0", "None if len == 0"),
 ("the right token", "Some(t) if *currency != ZERO && t == *currency && len == 16", "Some(_) if *currency != ZERO && len == 16"),
 ("a token does not pay ckb", "Some(t) if *currency != ZERO && t == *currency && len == 16", "Some(t) if (*currency == ZERO || t == *currency) && len == 16"),
 ("token data is 16 bytes", "t == *currency && len == 16", "t == *currency && len >= 16"),
 ("amount paid", "if got < amount {", "if false {"),
 ("sale pays someone", "if pay_to == ZERO || end == 0", "if end == 0"),
 ("sale price not zero", "|| end == 0 || start", "|| start"),
 ("sale price below 2^96", "start >= PRICE_LIMIT || !(fixed || falling)", "!(fixed || falling)"),
 ("fixed sale has no times", "start == end && t0 == 0 && t1 == 0", "start == end"),
 ("price only falls", "let falling = end < start && t0", "let falling = t0"),
 ("times in order", "t0 < t1 && t1 - t0 < 1 << 32", "t1.wrapping_sub(t0) < 1 << 32"),
 ("times less than 2^32 apart", " && t1 - t0 < 1 << 32", ""),
 ("before t0 the price is start", "if t <= self.t0 {", "if false {"),
 ("price at a time", "* (t - self.t0) as u128", "* (t - self.t0 + 1) as u128"),
 ("seconds, not milliseconds", "Ok(ms / 1000)", "Ok(ms)"),
 ("not its own source", "if source == own_type || load", "if load"),
 ("authenticator data is whole", "if auth_data.len() < 37 || auth_data[32]", "if auth_data[32]"),
 ("user present", "auth_data.len() < 37 || auth_data[32] & 1 == 0", "auth_data.len() < 37"),
 ("client data is an assertion", "&& &client_data[..n] == CLIENT_DATA_HEAD\n", "\n"),
 ("client data is this text", "&& client_data[n..n + want.len()] == want[..]\n", "\n"),
 ("client data ends the text", "\n                && client_data[n + want.len()] == b'\"';", ";"),
 ("event data is not empty", "if len == 0 || len > MAX_EVENT_DATA {", "if len > MAX_EVENT_DATA {"),
 ("event data has a limit", "if len == 0 || len > MAX_EVENT_DATA {", "if len == 0 {"),
 ("an event has a cap", "if max == 0 {", "if false {"),
 ("an issue is of one or more", "if n == 0 || n > MAX_ISSUE {", "if n > MAX_ISSUE {"),
 ("an issue has a limit", "if n == 0 || n > MAX_ISSUE {", "if n == 0 {"),
 ("a mint without a commitment is blank", "if !free && content != &ZERO {", "if false {"),
 ("committed content", "    if cur != t.dna_root {", "    if false {"),
 ("a source is a shard at all", "    if !is_shard(dep)? {", "    if false {"),
 ("a source has this code", "ty.code_hash().as_slice() == own.code_hash().as_slice()\n        && ", ""),
 ("a source has this hash type", "        && ty.hash_type().as_slice() == own.hash_type().as_slice()\n", ""),
 ("a source has 64 bytes of args", "        && args.len() == 64\n        && args[32..]", "        && args.len() >= 32\n        && args[32..]"),
 ("a source names this guard", "\n        && args[32..] == mine[32..])", ")"),
 ("source is that cell", "!= Some(*source) {", "!= Some(*source) && false {"),
 ("source version", "Ok(n) if n == DATA_LEN && d[0] == VERSION => {}", "Ok(n) if n == DATA_LEN => {}"),
 ("source data length", "Ok(n) if n == DATA_LEN && d[0] == VERSION => {}\n        _ =>", "Ok(_) | Err(SysError::LengthNotEnough(_)) if d[0] == VERSION => {}\n        _ =>"),
 ("the source's proof is read", "Ok(true) => Ok(()),\n        _ => Err(Error::BadSource),", "Ok(_) => Ok(()),\n        _ => Err(Error::BadSource),"),
 ("time limit", "if until != 0 && header_seconds(0, Source::GroupInput)? >= until {", "if until != 0 && header_seconds(0, Source::GroupInput)? > until {"),
 ("time limit at all", "if until != 0 && header_seconds(0, Source::GroupInput)? >= until {", "if false {"),
 ("until is signed", "push_dec(&mut t, until as u128);", "push_dec(&mut t, 0);"),
 # refused in two places: turned off in both
 ("unknown algorithm", ("if alg > 1 {", "_ => return Err(Error::BadAuth),"), ("if false {", "_ => {}")),
 ("the signature counts", "Ok(0) => Ok(()),\n        _ => Err(Error::BadSignature),", "Ok(_) => Ok(()),\n        _ => Err(Error::BadSignature),"),
 ("event id from the creator", 'event_key(&h(&[b"e", me, &salt]))', 'event_key(&h(&[b"e", &salt]))'),
 ("cap", "if e.issued > e.max {", "if false {"),
 ("recipient not zero", "if to == ZERO {\n                    return", "if false {\n                    return"),
 ("new owner not zero", "if to == ZERO {\n                return", "if false {\n                return"),
 ("list shows falls to", 'lines.push((b"falls to", dec_text(sale.end)));', ""),
 ("list shows currency", "if sale.currency == ZERO { b\"shannon (100000000 is 1 CKB)\".to_vec() } else { h32_text(&sale.currency) }", "b\"shannon (100000000 is 1 CKB)\".to_vec()"),
 ("list shows the buyer", "if sale.only != ZERO {\n                lines", "if false {\n                lines"),
 ("list shows the royalty", "if b.rules.royalty != 0 {\n                let mut t", "if false {\n                let mut t"),
 ("seller not zero", "if seller == ZERO || to == ZERO", "if to == ZERO"),
 ("buyer not zero", "if seller == ZERO || to == ZERO", "if seller == ZERO"),
 ("only that buyer", "if sale.only != ZERO && sale.only != to {", "if false {"),
 ("price falls", "if sale.falls() { sale.price_at", "if false { sale.price_at"),
 ("royalty of this event", "if e.terms.rules != b.rules {", "if false {"),
 ("the seller's part", "&sale.currency, price - part)?;", "&sale.currency, price - part - part)?;"),
 ("the organizer's part", "if part > 0 {\n", "if false {\n"),
 ("the event is read on a fill", "            ch.push(read);\n", ""),
 ("mint only when open", "if !e.terms.open {", "if false {"),
 ("mint within the cap", "if number > e.max {", "if false {"),
 ("mint is paid", "if e.terms.price > 0 {", "if false {"),
 ("two different badges", "if a.id == b.id && a.number == b.number {", "if false {"),
 ("swap names the other seq", '(b"for seq", dec_text(x.seq as u128))', '(b"for seq", dec_text(0))'),
 ("swap names the other badge", '(b"for number", dec_text(x.number as u128))', '(b"for number", dec_text(0))'),
 ("swap clears both listings", "&owner_b, &ZERO)?, b.moved(&owner_b, &old_b, &owner_a, &ZERO)?])", "&owner_b, &ZERO)?, b.moved(&owner_b, &old_b, &owner_a, &old_b)?])"),
 ("swap clears the first listing", "a.moved(&owner_a, &old_a, &owner_b, &ZERO)?", "a.moved(&owner_a, &old_a, &owner_b, &old_a)?"),
 ("export goes somewhere", "if dest == ZERO || dest == *own_type {\n                return Err(Error::BadDestination);\n            }\n            let owner", "if dest == *own_type {\n                return Err(Error::BadDestination);\n            }\n            let owner"),
 ("a badge is not exported to its own shard", "if dest == ZERO || dest == *own_type {\n                return Err(Error::BadDestination);\n            }\n            let owner", "if dest == ZERO {\n                return Err(Error::BadDestination);\n            }\n            let owner"),
 ("event export goes somewhere", "if dest == ZERO || dest == *own_type {\n                return Err(Error::BadDestination);\n            }\n            Ok", "if dest == *own_type {\n                return Err(Error::BadDestination);\n            }\n            Ok"),
 ("an event is not exported to its own shard", "if dest == ZERO || dest == *own_type {\n                return Err(Error::BadDestination);\n            }\n            Ok", "if dest == ZERO {\n                return Err(Error::BadDestination);\n            }\n            Ok"),
 ("export keeps the rules", 'h(&[b"x", dest, owner, content, &rules.bytes()])', 'h(&[b"x", dest, owner, content])'),
 ("event import is proven", "            held_by(own_type, &source, dep, proof, event_key(&old_id), e.exported(own_type))?;\n", ""),
 ("import remembers the source", "            e.from = source;\n", ""),
 ("imported id", 'event_key(&h(&[b"i", &source, &old_id]))', 'event_key(&h(&[b"i", &old_id]))'),
 ("badge import is proven", "            held_by(own_type, &e.from, dep, proof, badge_key(&old_id, number), gone)?;\n", ""),
 ("imported number", "if number == 0 || number > e.issued {", "if false {"),
 ("imported content", "            check_content(r, &e, number, &content, true)?;\n            let dep", "            { let k = r.u8()? as usize; r.take(k * 32)?; }\n            let dep"),
 ("imported owner not zero", "            if owner == ZERO {\n                return Err(Error::ZeroOwner);\n            }\n            check_content", "            check_content"),
 ("the event is read on an import", "vec![(event_key(&id), v, v), (badge_key(&id, number), ZERO", "vec![(badge_key(&id, number), ZERO"),
 ("witness limit", "if len > MAX_WITNESS {", "if false {"),
 ("an entry goes on from its last value", "if e.2 != old {", "if false {"),
 ("action count", "if n == 0 || n > MAX_ACTIONS {", "if false {"),
 ("heat", "if new_heat != heat {", "if false {"),
 ("too hot", "if steps > TOLL_MAX_STEPS {", "if false {"),
 ("toll", "if out_cap < in_cap.checked_add(toll).ok_or(Error::TollNotPaid)? {", "if false {"),
 ("capacity kept", "    if out_cap < in_cap {", "    if false {"),
 ("the lock stays", "    if !lock_ok {", "    if false {"),
 ("one actor", "Some(_) => return Err(Error::MixedActors),", "Some(_) => {}"),
 ("never destroyed", "return Err(if has_in { Error::NoDestroy } else { Error::Arity });", "return Ok(());"),
 ("starts empty and cold", "if new_root == ZERO && new_heat == 0 { Ok(()) }", "if true { Ok(()) }"),
 ("type id", "ckb_std::type_id::check_type_id(0).map_err(|_| Error::TypeId)?;", ""),
 ("args length", "if args.len() != 64 {", "if args.len() < 64 {"),
 ("old root", "Ok(false) => return Err(Error::BadOldRoot),", "Ok(false) => {}"),
 ("new root", "Ok(false) => Err(Error::BadNewRoot),", "Ok(false) => Ok(()),"),
 ("data version", "if d.len() != DATA_LEN || d[0] != VERSION {", "if d.len() != DATA_LEN {"),
 ("the issuer or the organizer issues", "if e.issuer == ZERO || e.issuer != *me {", "if false {"),
 ("an issuer that is not me", "if e.issuer == ZERO || e.issuer != *me {", "if e.issuer == ZERO {"),
 ("the issuer may issue", "if e.issuer == ZERO || e.issuer != *me {", "if true {"),
 ("the organizer is checked at all", "        if self.organizer != *me {", "        if false {"),
 ("only the organizer exports an event", "let e = Event::read(r)?;\n            e.organized_by(me)?;\n            let dest", "let e = Event::read(r)?;\n            let dest"),
 ("only the organizer imports an event", "e.organized_by(me)?;\n            if e.max == 0", "if e.max == 0"),
 ("an imported event has a cap", "if e.max == 0 {", "if false {"),
 ("an imported event is within its cap", "if e.issued > e.max {\n                return Err(Error::CapExceeded);\n            }\n            let len", "let len"),
 ("only the organizer hands over", "e.organized_by(me)?;\n            let (organizer, issuer)", "let (organizer, issuer)"),
 ("an event that left stays there", "before, e.entry(&gone))])", "before, e.value())])"),
 ("only the organizer revokes", "e.organized_by(me)?;\n            Ok(vec![b.change(&owner, &old_listing, REVOKED)", "Ok(vec![b.change(&owner, &old_listing, REVOKED)"),
 ("only the organizer amends", "e.organized_by(me)?;\n            let after", "let after"),
 ("the issuer is in the event's value", "&[&self.organizer, &self.issuer, &self.from", "&[&self.organizer, &ZERO, &self.from"),
 ("new organizer not zero", "if organizer == ZERO {", "if false {"),
 ("a hand over changes something", "if organizer == e.organizer && issuer == e.issuer {", "if false {"),
 ("a new organizer has a cell", "pay(last_pay, index, &organizer, &ZERO, 0)?;", "let _ = index;"),
 ("the organizer's cell only when it changes", "if organizer != e.organizer {", "if true {"),
 ("the organizer is replaced", "            e.organizer = organizer;\n", ""),
 ("the issuer is replaced", "            e.issuer = issuer;\n", ""),
 ("revoke names an owner", "if owner == ZERO {", "if false {"),
 ("revoke only what is revocable", "if !b.rules.has(REVOCABLE) {", "if false {"),
 ("the event is read on a revoke", "REVOKED), read])", "REVOKED)])"),
 ("a revoked badge is not a burned one", "const REVOKED: [u8; 32] = [0xfe; 32];", "const REVOKED: [u8; 32] = [0xff; 32];"),
 ("amend owner not zero", "if owner == ZERO || to == ZERO", "if to == ZERO"),
 ("amend new owner not zero", "if owner == ZERO || to == ZERO", "if owner == ZERO"),
 ("amend changes something", "if !moves && !changes {", "if false {"),
 ("recover only what is recoverable", "(moves && !b.rules.has(RECOVERABLE)) || ", ""),
 ("change only what is mutable", " || (changes && !b.rules.has(MUTABLE))", ""),
 ("amend moves the seq", "badge_value(&to, &content, b.next()?, &b.rules, &ZERO)", "badge_value(&to, &content, b.seq, &b.rules, &ZERO)"),
 ("amend clears the listing", "b.next()?, &b.rules, &ZERO);", "b.next()?, &b.rules, &old_listing);"),
 ("the event is read on an amend", "b.change(&owner, &old_listing, after), read", "b.change(&owner, &old_listing, after)"),
 ("mint recipient not zero", "if to == ZERO {\n                return Err(Error::ZeroOwner);\n            }\n            let before", "let before"),
 ("a cell under the guard is no actor", "code_hash().as_slice() == guard {\n                return", "code_hash().as_slice() == guard && false {\n                return"),
 ("hash type", "if script.hash_type().as_slice() != [HASH_TYPE] {", "if false {"),
 ("one shard in", "if present(1, Source::GroupInput) || present(1, Source::GroupOutput) {", "if present(1, Source::GroupOutput) {"),
 ("one shard out", "if present(1, Source::GroupInput) || present(1, Source::GroupOutput) {", "if present(1, Source::GroupInput) {"),
]
# These change no result: another check refuses the same transactions.
TWICE = {
 "one shard in": "the type id check refuses two cells of a shard first (11)",
 "a source has 64 bytes of args": "what follows the first 32 bytes must equal the 32 of the guard",
 "one shard out": "the type id check refuses two cells of a shard first (11)",
}
LISTS = {"type": ("type", "badge-shard", TYPE)}

def main():
    if "--patterns" in sys.argv:
        for folder, _, muts in LISTS.values():
            text = (ROOT / "contracts" / folder / "src/main.rs").read_text()
            for label, a, _ in muts:
                for x in ([a] if isinstance(a, str) else a):
                    if x not in text: print("NO PATTERN", folder, label)
        return
    which = sys.argv[1] if len(sys.argv) > 1 else "type"
    only = sys.argv[2] if len(sys.argv) > 2 else ""
    if which == "guard":
        sys.path.insert(0, str(ROOT / "scripts"))
        from mutants_guard import GUARD, TWICE as guard_twice
        LISTS["guard"] = ("guard", "badge-guard", GUARD)
    twice = guard_twice if which == "guard" else TWICE
    folder, name, muts = LISTS[which]
    src = ROOT / "contracts" / folder
    crate, tests, alone = (WORK / "contracts" / d for d in (folder, "tests", "guard-tests"))
    for d in (crate, tests, alone):
        shutil.rmtree(d / "src", ignore_errors=True); shutil.rmtree(d / "tests", ignore_errors=True)
    skip = shutil.ignore_patterns("target", "target-upg")
    shutil.copytree(src, crate, dirs_exist_ok=True, ignore=skip)
    shutil.copytree(ROOT / "contracts/tests", tests, dirs_exist_ok=True, ignore=skip)
    shutil.copytree(ROOT / "contracts/guard-tests", alone, dirs_exist_ok=True, ignore=skip)
    goods = {}
    for f in ("main.rs", "smt.rs"):
        if (crate / "src" / f).exists():
            goods[f] = (crate / "src" / f).read_text().replace("\r\n", "\n")
            (crate / "src" / f).write_text(goods[f])
    env = dict(os.environ, MODEL_SEEDS="6", MODEL_STEPS="50")
    env["SHARD_GUARD" if which == "type" else "SHARD_TYPE"] = "none"
    env["SHARD_TYPE" if which == "type" else "SHARD_GUARD"] = env["GUARD_BIN"] = str(crate / T / name)
    def judge():
        b = subprocess.run([CARGO, "build", "--release", "--locked", "-q"], cwd=crate, capture_output=True, text=True)
        if b.returncode:
            return "NO BUILD", b.stderr[-300:]
        # the guard has a suite of its own too: its cell, its proof reader
        suites = [(tests, ["--test", "shard", "--test", "promises", "--test", "model"])] + [(alone, [])] * (which == "guard")
        out = ""
        for d, args in suites:
            r = subprocess.run([CARGO, "test", "--release", "--locked", "--no-fail-fast", *args], cwd=d, env=env, capture_output=True, text=True)
            assert "test result" in r.stdout, r.stderr[-2000:]
            out += r.stdout
        failed = sorted({l.split()[1] for l in out.splitlines() if l.startswith("test ") and l.endswith("FAILED")})
        return ("KILLED" if failed else "SURVIVED"), ", ".join(failed[:3]) + (f" and {len(failed) - 3} more" if len(failed) > 3 else "")
    v, why = judge()
    assert v == "SURVIVED", f"the script as it is must pass: {v} {why}"
    bad = 0; n = 0
    part, parts = map(int, os.environ.get("MUT_PART", "0/1").split("/"))
    for label, a, b in muts[part::parts]:
        if not re.search(only, label):
            continue
        n += 1
        file = crate / "src" / ("smt.rs" if label.startswith("smt ") else "main.rs"); good = goods[file.name]
        pairs = [(a, b)] if isinstance(a, str) else list(zip(a, b))
        if any(good.count(x) < 1 for x, _ in pairs):
            print("NO PATTERN", label); bad += 1; continue
        text = good
        for x, y in pairs:
            text = text.replace(x, y, 1)
        file.write_text(text)
        v, why = judge()
        file.write_text(good)
        if v == "SURVIVED" and label in twice:
            v, why = "TWICE", twice[label]
        bad += v not in ("KILLED", "TWICE")
        print(f"{v:9} {label} -> {why}", flush=True)
    print(f"{n - bad} of {n} killed or refused twice")
    sys.exit(bool(bad))
main()
