# A reader

An app that has to show somebody's badges would otherwise read every transaction of the shard. A reader has
read them already, and answers with a proof. It needs a CKB node with its indexer, and holds no key:

```
cd devnet && npm ci
CKB_RPC=http://127.0.0.1:8114 node reader/serve.mjs shard/testnet-v3.json   # http://127.0.0.1:8790
```

| GET | |
|---|---|
| `/v1/shard` | the cell it has read up to, and how much is in it |
| `/v1/owner/<lock hash>?after=0` | the badges of an owner, 100 at a time, with their collections |
| `/v1/sticker/<collection>/<number>` | one badge, its collection, and every transaction that changed it |
| `/v1/collections`, `/v1/collection/<id>` | collections |
| `/v1/proof/<collection>/<number>` | the proof alone, as a transaction that moves the badge carries it |

`devnet/reader/check.mjs` is the app's side: it rebuilds every value, climbs to the root, and compares it
with the live cell read from a node of the app's own. A reader cannot invent a badge, change one or name
another owner. It can keep one back, so `ask` takes several readers and joins what each one proves. A
badge missing from an answer is not a proof that it does not exist.

What it has read is kept in a file, about 670 bytes for each transaction, and checked against the root when it
starts. A change of the chain is undone in place up to 200 transactions back. Measured on 2026-12-23, on a
desktop with made-up histories of one shard:

| badges | transactions | start from the file | memory in use | an owner's answer |
|---|---|---|---|---|
| 100,000 | 100,000 | 6 s | 0.5 GB | 0.2 ms |
| 500,000 | 600,000 | 40 s | 2.1 GB | 0.7 ms |

The testnet shard, 39 transactions, took 2 to 3 seconds through a public node.
