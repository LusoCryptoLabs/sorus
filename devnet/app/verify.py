# Checks a sticker without trusting the page that gave you this file.
# It uses only Python (3.7 or later) and installs nothing. Read it before you run it: it makes one
# request to a public CKB node, to read one cell. It signs nothing, sends nothing and writes nothing.
#
#   python verify.py                       asks a public node for the root
#   python verify.py https://other.node/   asks another node, yours for example
#   python verify.py --change 7            changes byte 7 of the content first: it must fail
import hashlib, json, sys, urllib.request

# What the page says about the sticker. If anything here is false, the sums do not match.
BADGE = json.loads('''@BADGE@''')

def H(*parts):  # the hash of CKB: 32 byte blake2b with the mark "ckb-default-hash"
    return hashlib.blake2b(b"".join(parts), digest_size=32, person=b"ckb-default-hash").digest()
def raw(x): return bytes.fromhex(x[2:])
def u32(n): return n.to_bytes(4, "little")
def bit(key, i): return key[i // 8] >> (i % 8) & 1
ZERO = bytes(32)

# A node of the tree is a hash, or a run of empty neighbours kept as (base, bits, how many).
def hash_of(node): return node if isinstance(node, bytes) else H(b"\x02", node[0], node[1], bytes([node[2] % 256]))
def with_empty(height, key, node, right):
    base, bits, n = (H(bytes([height]), key, node), ZERO, 0) if isinstance(node, bytes) else node
    if right: bits = bits[:height // 8] + bytes([bits[height // 8] | 1 << height % 8]) + bits[height // 8 + 1:]
    return base, bits, n + 1
def join(height, key, left, right):
    if left == ZERO: return ZERO if right == ZERO else with_empty(height, key, right, True)
    if right == ZERO: return with_empty(height, key, left, False)
    return H(b"\x01", bytes([height]), key, hash_of(left), hash_of(right))

def climb(key, value, proof):  # from the leaf to the root, 256 floors
    node, height, p, neighbours = None, 0, 0, 0
    while p < len(proof):
        op = proof[p]; p += 1
        if op == 0x4C: node = value; continue                                 # starts at the leaf
        if op == 0x50: others = [proof[p:p + 32]]; p += 32                    # one neighbour
        elif op == 0x51:                                                      # a neighbour with empty floors under it
            other = proof[p + 1:p + 33], proof[p + 33:p + 65], proof[p]; p += 65
            rest = int.from_bytes(other[1], "little") & ~((1 << height) - (1 << max(height - other[2], 0)))
            if not 1 <= other[2] <= height or rest: raise SystemExit("bad proof")
            others = [other]
        elif op == 0x4F: others = [ZERO] * (proof[p] or 256); p += 1          # floors with no neighbour
        else: raise SystemExit("bad proof")
        for other in others:
            above = (int.from_bytes(key, "little") >> height + 1 << height + 1).to_bytes(32, "little")
            node = join(height, above, other, node) if bit(key, height) else join(height, above, node, other)
            if other != ZERO:
                neighbours += 1; print("  floor %3d: joined with neighbour %s, gives %s" % (height, hash_of(other).hex()[:12], hash_of(node).hex()[:12]))
            height += 1
    if height != 256: raise SystemExit("the proof does not reach the root")
    return hash_of(node), neighbours

def root_on_chain(url):  # the cell of the collection, as the node has it now
    t = BADGE["type"]
    ask = {"id": 1, "jsonrpc": "2.0", "method": "get_cells", "params": [{"script": {"code_hash": t["codeHash"], "hash_type": t["hashType"], "args": t["args"]}, "script_type": "type", "script_search_mode": "exact"}, "asc", "0x2"]}
    r = urllib.request.Request(url, json.dumps(ask).encode(), {"content-type": "application/json", "user-agent": "verify-sticker"})
    cells = json.load(urllib.request.urlopen(r, timeout=30))["result"]["objects"]
    if len(cells) != 1: raise SystemExit("the node did not return exactly one cell")
    data = raw(cells[0]["output_data"])  # version (1 byte) | root (32) | heat (1)
    if len(data) != 34 or data[0] != 3: raise SystemExit("the cell is not of version 3 of this protocol")
    return data[1:33], cells[0]["out_point"]["tx_hash"]

args = sys.argv[1:]
content = bytearray(raw(BADGE["content"])) if BADGE["content"] else None
if "--change" in args:
    i = args.index("--change"); n = int(args[i + 1]); del args[i:i + 2]
    if not content or not 1 <= n <= 32: raise SystemExit("there are 32 bytes of content, from 1 to 32 (a burned sticker has none)")
    content[n - 1] ^= 1; print("Byte %d changed. From here on this is a forgery.\n" % n)
node = args[0] if args else "https://testnet.ckb.dev/"

sys.stdout.reconfigure(errors="backslashreplace")  # the name may have letters this screen cannot show
print("%s, number %d" % ("".join(c if c.isprintable() else "?" for c in BADGE["name"]), BADGE["number"]))
key = H(b"\x02", raw(BADGE["id"]), u32(BADGE["number"]))
rules = BADGE["rules"]
if BADGE["burned"]: print("said to be burned"); value = b"\xff" * 32
elif BADGE["revoked"]: print("said to be revoked by the organizer"); value = b"\xfe" * 32
else:
    marks = sum(f for k, f in (("bound", 2), ("revocable", 4), ("recoverable", 8), ("mutable", 16)) if rules.get(k))
    can = [t for k, t in (("revocable", "end it"), ("recoverable", "give it to another owner"), ("mutable", "change its content")) if rules.get(k)]
    print("owner     %s\ncontent   %s\nrules     %s, %g%% of each sale to the creator" % (BADGE["owner"], content.hex(), "cannot change owner" if rules["bound"] else "can change owner", rules["royalty"] / 100))
    print("powers    the organizer %s" % ("can " + ", ".join(can) if can else "cannot touch it"))
    if BADGE["listing"] and raw(BADGE["listing"]) != ZERO: print("for sale, terms %s" % BADGE["listing"])
    value = H(raw(BADGE["owner"]), bytes(content), u32(BADGE["seq"]), bytes([marks]), rules["royalty"].to_bytes(2, "little"), raw(BADGE["listing"]) if BADGE["listing"] else ZERO)
computed, neighbours = climb(key, value, raw(BADGE["proof"]))
real, tx = root_on_chain(node)
print("\nroot computed here   %s\nroot on chain        %s\n  as given by %s, transaction %s\n" % (computed.hex(), real.hex(), node, tx))
if computed == real: print("MATCH")
else: print("NO MATCH" + ("" if "--change" in sys.argv else ". If the collection changed since you downloaded this, download it again.")); sys.exit(1)
