"""The tree of SPEC.md section 15, written from that section alone, with no dependencies, against the
transactions of vectors/shard-v3.json: every accepted one must give both roots, by its proof and by the
whole set of entries.
    python3 scripts/tree_check.py"""
import hashlib, json, pathlib

EMPTY = bytes(32)


def H(*parts):
    return hashlib.blake2b(b"".join(parts), digest_size=32, person=b"ckb-default-hash").digest()


def bit(k, i):
    return k[i // 8] >> (i % 8) & 1


def path(k, h):
    n = int.from_bytes(k, "little")
    return (n >> (h + 1) << (h + 1)).to_bytes(32, "little")


class Run:
    def __init__(self, count, base, bits):
        self.count, self.base, self.bits = count, base, bits


def value(n):
    return H(b"\2", n.base, n.bits, bytes([n.count])) if isinstance(n, Run) else n


def join(k, h, left, right):
    if left == EMPTY and right == EMPTY:
        return EMPTY
    if left != EMPTY and right != EMPTY:
        return H(b"\1", bytes([h]), path(k, h), value(left), value(right))
    side = right != EMPTY
    n = right if side else left
    if not isinstance(n, Run):
        n = Run(0, H(bytes([h]), path(k, h), n), EMPTY)
    bits = (int.from_bytes(n.bits, "little") | side << h).to_bytes(32, "little")
    return Run((n.count + 1) % 256, n.base, bits)


def whole(entries, h=256):
    """The node at height h that holds these entries."""
    if not entries:
        return EMPTY
    if h == 0:
        (v,) = entries.values()
        return v
    k = next(iter(entries))
    sides = [{a: v for a, v in entries.items() if bit(a, h - 1) == s} for s in (0, 1)]
    return join(k, h - 1, whole(sides[0], h - 1), whole(sides[1], h - 1))


def by_proof(proof, leaves):
    keys, stack, i = sorted(leaves, key=lambda k: k[::-1]), [], 0

    def take(n):
        nonlocal i
        i += n
        assert i <= len(proof), "cut short"
        return proof[i - n:i]

    def beside(sibling):
        k, h, n = stack.pop()
        assert h < 256
        pair = (sibling, n) if bit(k, h) else (n, sibling)
        stack.append((k, h + 1, join(k, h, *pair)))

    while i < len(proof):
        op = take(1)[0]
        if op == 0x4C:
            k = keys.pop(0)
            stack.append((k, 0, leaves[k]))
        elif op == 0x50:
            beside(take(32))
        elif op == 0x51:
            count, h = take(1)[0], stack[-1][1]
            base, bits = take(32), take(32)
            assert 1 <= count <= h and all(h - count <= b < h for b in range(256) if bit(bits, b))
            beside(Run(count, base, bits))
        elif op == 0x48:
            (k2, h2, n2), (k1, h1, n1) = stack.pop(), stack.pop()
            assert h1 == h2 and path(k1, h1) == path(k2, h1) and bit(k1, h1) != bit(k2, h1)
            pair = (n2, n1) if bit(k1, h1) else (n1, n2)
            stack.append((k1, h1 + 1, join(k1, h1, *pair)))
        elif op == 0x4F:
            for _ in range(take(1)[0] or 256):
                beside(EMPTY)
        else:
            raise AssertionError("unknown step")
    assert len(stack) == 1 and stack[0][1] == 256 and not keys
    return value(stack[0][2])


def main():
    b = lambda x: bytes.fromhex(x[2:])
    file = pathlib.Path(__file__).parent.parent / "vectors/shard-v3.json"
    shards, n = {}, 0
    for t in json.loads(file.read_text(encoding="utf8"))["transactions"]:
        if t["expect"] != "ok":
            continue
        entries = shards.setdefault(t["shard"], {})
        roots = b(t["shard_in"]["root"]), b(t["shard_out"]["root"])
        first, last = {}, {}
        for c in t["changes"]:
            k = b(c["key"])
            first.setdefault(k, b(c["before"]))
            last[k] = b(c["after"])
        if not t.get("standalone"):  # those start from a shard of their own
            assert value(whole(entries)) == roots[0], t["name"]
            assert all(entries.get(k, EMPTY) == v for k, v in first.items()), t["name"]
            entries.update(last)
            assert value(whole(entries)) == roots[1], t["name"]
        proof = b(t["proof"])
        assert b(t["output_type"]).endswith(proof)
        assert (by_proof(proof, first), by_proof(proof, last)) == roots, t["name"]
        n += 1
    print(f"{n} transactions, {sum(map(len, shards.values()))} entries: every root agrees")


main()
