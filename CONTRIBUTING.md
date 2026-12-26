# Contributing

Issues and pull requests are welcome. For something large, open an issue first, so nobody works for nothing.

- A change to a script comes with a test that fails without it, and with `SPEC.md` changed in the same pull request.
- A change to the package comes with a test in `devnet/sdk/local.test.mjs`, or in
  `crowd.test.mjs` for the gatherer and for several shards. A block added to `docs/GUIDE.md` runs in
  `devnet/sdk/guide.test.mjs` as it is written.
- A recipe is a page in `docs/cookbook`, with a check of what it does in `devnet/examples/cookbook.test.mjs`.
- Commit subjects look like `fix(sdk): wait for the shard's turn`.

How to build and test is in the [README](README.md#build-and-test). Another implementation, in any language, is very
welcome: `SPEC.md` and `vectors/` are written for it.

## Words

| Word | What it is |
|---|---|
| badge | one object: a badge, a ticket, a collectible. The example site calls it a sticker |
| collection | the badges one organizer made under one name. `SPEC.md` and the scripts call it an event |
| shard | the cell that holds the root of the tree |
| type, guard | the two scripts of a shard |
| `devnet/` | all the JavaScript, not only what runs on a local chain |

## Versions

The package follows semver; before 1.0 a minor version can break. `CHANGELOG.md` says which. The format has a version of
its own, 3 now, written in the shard's cell. A new format is a new shard: the scripts of an old one in its final form
never change.
