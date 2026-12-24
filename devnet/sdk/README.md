# ckb-sorus

Badges, tickets and collectibles on Nervos CKB that nobody locks CKB to hold. On testnet for now.

```
npm install ckb-sorus @ckb-ccc/core
```

```js
import { Sorus } from 'ckb-sorus'

const sorus = Sorus.testnet()
const made = await sorus.create(signer, { name: 'CKB Meetup Porto', max: 40, issue: [ana, joao] }).send()

await sorus.badgesOf(ana)
await sorus.give(anaSigner, made.collection, 1, joao).send()
```

`signer` is any CCC signer, and `ana` and `joao` are CKB addresses. `build()` gives the transaction, `check()` has a node
run it and sends nothing, `send()` waits for its turn in the shared cell and sends it. The
[guide](https://github.com/LusoCryptoLabs/sorus/blob/main/docs/GUIDE.md) has the rest: pictures, sales, tickets that can be
cancelled, owners with only a passkey, swaps, proofs, and a gatherer and several shards for a crowd.

Site: https://sorus.lusocryptolabs.com
