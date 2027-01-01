# Sorus

Badges, tickets and collectibles on Nervos CKB that nobody locks CKB to hold.

You make a collection and give a badge to a person. They pay nothing, hold no CKB, and it is theirs: they can
give it, sell it or burn it, and nobody else can, unless the collection says from the start that its organizer keeps
that power. A phone's passkey is enough to own one.

Try it: **https://sorus.lusocryptolabs.com** (testnet)

```js
import { Sorus } from 'ckb-sorus'

const sorus = Sorus.testnet()
const made = await sorus.create(signer, { name: 'CKB Meetup Porto', max: 40, issue: [ana, joao] }).send()

await sorus.badgesOf(ana)                                  // what a person holds
await sorus.give(anaSigner, made.collection, 1, joao).send() // it changes hands
```

`signer` is any CCC signer. The [guide](docs/GUIDE.md) goes from an empty project to a collection, a sale and an owner with
only a passkey, and each of its blocks is run by a test. [`event.mjs`](devnet/examples/event.mjs) is a whole example: people
open a link, connect a Cellula Wallet or JoyID and get the badge of an event, with no CKB.

The [cookbook](docs/cookbook/README.md) has eleven recipes: pictures made of layers, parts or pieces, traits, attendance, tickets and
certificates.

## How it works

An object has no cell of its own. One shared cell, a shard, holds the root of a sparse Merkle tree with every
collection and every badge. Two scripts check each change against the owner's signature, each on its own, and
both must accept it. Everything needed to rebuild the tree is in the transactions, so anyone can check who
owns what from a CKB node.

- Holding costs nothing. An action costs a transaction fee, and somebody else can pay it.
- An owner is any CKB lock, a plain key or a passkey. A key or a passkey signs a text people can read, and
  whoever sends it cannot change it.
- A collection's cap, royalty and powers over its badges are fixed when it is made.
- There is no admin and no fee to us. In the final form the scripts are named by their hash and cannot change.
  On testnet we can still replace them, and the package finds them where they are.

[SPEC.md](SPEC.md) has the format, the rules and the error codes.

## A crowd at once

A shard is one cell, so people take turns on it. A collection can use several. We ran a thousand people with no CKB
of their own against a local node on 2026-12-27, with the block limits of mainnet and testnet: 3.5 billion cycles and
597,000 bytes. The same crowd, three times:

| | 8 shards | 2 shards | 1 shard |
|---|---|---|---|
| CKB locked, for everyone | 1,376 | 344 | 172 |
| 1,000 badges given | 1 block | 1 block | 25 blocks |
| 959 badges passed on, all signed at the same moment | 4 blocks | 11 blocks | 47 blocks |
| 41 bad requests mixed in | all refused | all refused | all refused |

It was a node of our own with no other traffic. A public network is shared, and we have not run this there yet.
To repeat it, with `offckb node` in another shell: `cd devnet/shard && PEOPLE=1000 LANES=8 node crowd.mjs`.
offckb allows 10 billion cycles in a block, so set `max_block_cycles = 3_500_000_000` in the chain spec of its node
before the first start.

## What it does not do

- It is on testnet, not on mainnet, and testnet data can be replaced at any time.
- A shard is one cell, so it takes few updates in a block. For a crowd the package has a gatherer, and collections over several shards.
- Nothing written can be erased: owners, names and pictures are public for ever.
- A name proves nothing. Anyone can make a collection called like yours, so apps keep a list of the ids they trust.
- An object that must be a cell, to work with other scripts or to carry its own CKB, is better as a
  [Spore](https://github.com/sporeprotocol). A Spore needs nothing shared, and its value is in the object itself.

Section 10 of `SPEC.md` has the rest.

## In this repository

| Path | |
|---|---|
| [`docs/GUIDE.md`](docs/GUIDE.md) | making, giving, selling and proving badges |
| [`docs/cookbook`](docs/cookbook/README.md) | eleven recipes, with their code and pictures |
| [`docs/READER.md`](docs/READER.md) | a server for apps with many users, whose answers are checked |
| [`docs/CHECKS.md`](docs/CHECKS.md) | what was tested, how, and the numbers |
| `SPEC.md`, `vectors/` | for another implementation: the rules, and transactions with their results |
| `contracts/type`, `contracts/guard` | the two scripts, in Rust |
| `bin/`, `checksums.txt` | their reference binaries, `final` and `upgradable` for testnet |
| `devnet/sdk`, `devnet/examples` | the package, and an event where people claim a badge with a phone |
| `devnet/shard`, `devnet/reader`, `devnet/app` | builders and gatherer, the reader, the example site |

## Build and test

Rust through rustup, as in `rust-toolchain.toml`, and `riscv64-unknown-elf-gcc`. `make build` also installs the
nightly that the final form is built with: its bytes lock CKB, so it is built small (the comment in the `Makefile`).

```
make test              # build, both scripts, each alone, the guard's own tests, the tree in Python
make test-reference    # the binaries in bin/, and the vectors
sh scripts/repro.sh    # rebuild bin/ in a container and compare byte for byte
```

A build outside the container passes the tests but may give other bytes: the version of the C compiler and
the path of the cargo home end up in the binary.

The package's tests need a local node and Node 24:

```
npm install -g @offckb/cli && offckb node      # in another shell
cd devnet && npm ci && node --test sdk/local.test.mjs
```

They take about ten minutes, one file at a time. The others, also in `devnet`:

| Tests | They need |
|---|---|
| `sdk/crowd.test.mjs` | the local node: the gatherer, and a collection over three shards |
| `sdk/guide.test.mjs`, `examples/event.test.mjs`, `examples/cookbook.test.mjs` | the local node, and `PLAYWRIGHT=<path to playwright>` for a browser |
| `reader/reader.test.mjs`, `shard/gather.test.mjs`, `app/gate.test.mjs`, `app/year.test.mjs` | nothing |
| `shard/smt.test.mjs`, `app/prove.test.mjs`, `app/verify.test.mjs` | `SMT_TOOL=<path>`, the binary `cargo build --release` gives in `tools/smt-tool` |
| `app/server.test.mjs` | the network: it reads testnet |

`docker build -f app/Dockerfile -t sorus .`, in `devnet`, makes an image of the site, which listens on 8080.

Ideas, faults and pull requests: [CONTRIBUTING.md](CONTRIBUTING.md). Something that puts badges at risk:
[SECURITY.md](SECURITY.md).

## Licence

MIT.
