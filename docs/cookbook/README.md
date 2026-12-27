# Cookbook

Eleven small recipes for `ckb-sorus`. Each page is a whole thing to copy, and every block is run as it is written by
`devnet/examples/cookbook.test.mjs`. The pictures below came out of that run, on a local node.

**Pictures**

<table>
  <tr>
    <td align="center" width="260"><a href="01-picture.md"><img src="pictures/01.webp" width="220" alt="A postcard of a river town with a bridge and a boat"><br><b>1. One picture</b></a><br>kept on chain</td>
    <td align="center" width="260"><a href="02-layers.md"><img src="pictures/02.webp" width="220" alt="The same postcard at night, with lanterns"><br><b>2. Layers in one picture</b></a><br>put together before you issue</td>
    <td align="center" width="260"><a href="03-parts.md"><img src="pictures/03.webp" width="220" alt="Four postcards, each with other parts"><br><b>3. Parts on chain</b></a><br>each badge says which it uses</td>
  </tr>
  <tr>
    <td align="center"><a href="04-traits.md"><img src="pictures/04.webp" width="220" alt="Four landscapes in different colours"><br><b>4. Traits</b></a><br>drawn from the badge's 32 bytes</td>
    <td align="center"><a href="05-pieces.md"><img src="pictures/05.webp" width="220" alt="A postcard with one quarter still missing"><br><b>5. A picture in pieces</b></a><br>one at each event</td>
    <td align="center"><a href="06-dress.md"><img src="pictures/06.webp" width="220" alt="A postcard before and after lanterns were added"><br><b>6. Something to add later</b></a><br>the badge stays, its picture grows</td>
  </tr>
  <tr>
    <td align="center"><a href="07-trade-in.md"><img src="pictures/07.webp" width="220" alt="A picture cut in four pieces"><br><b>7. Four for one</b></a><br>pieces go in, the whole comes out</td>
    <td></td>
    <td></td>
  </tr>
</table>

**Uses**

| | |
|---|---|
| [8. Who was there](08-attendance.md) | proof of attendance, and what it opens later |
| [9. A ticket and a door](09-ticket.md) | cancel, move, and let in once |
| [10. A certificate](10-certificate.md) | a document anyone can check |
| [11. A watch and its papers](11-object.md) | a certificate that goes with the thing when it is sold |

## Is it the right tool

| You have | Use |
|---|---|
| many things, each with one owner: badges, tickets, diplomas, warranties, certificates of objects | Sorus |
| shares of one thing, or any amount that is divided | a token, with [xUDT](https://github.com/nervosnetwork/rfcs/blob/master/rfcs/0052-extensible-udt/0052-extensible-udt.md) |
| something only approved people may hold | an xUDT with a rule of its own. A Sorus badge goes to anybody, or it is `bound` and stays |
| one precious piece, or one that other scripts must hold, as for a loan | a [Spore](https://github.com/sporeprotocol), which has its own cell |
| something private | a hash here, and the document with its owner |

## Which one for a picture

| You want | Recipe | Kept on chain | Who puts it together |
|---|---|---|---|
| any app to show it with one call | 1, 2 | the whole picture | you, before issuing |
| many badges from a few drawings | 3 | each part once | the app that shows it |
| every badge different, with no files | 4 | 32 bytes for each | the app that shows it |
| people to come back | 5, 6 | the pieces, or the parts | the app that shows it |
| people to trade | 7 | which piece each one is | the app that shows it |

The scripts check who owns a badge and what its 32 bytes are. They do not know what the bytes mean, so recipes 3 to 7 are
rules between you and the apps that show them. Write yours in the collection's `about`, for others to follow.

## Before the first block

```
npm install ckb-sorus @ckb-ccc/core
```

```js setup
import { readFileSync } from 'node:fs'
import { ccc } from '@ckb-ccc/core'
import { Sorus, passkeyOwner, raw, verify, whoSigned } from 'ckb-sorus'

const sorus = Sorus.testnet()
const signer = new ccc.SignerCkbPrivateKey(sorus.client, PRIVATE_KEY) // the organizer, with a little test CKB
const art = name => ({ type: 'image/webp', data: readFileSync(`docs/cookbook/art/${name}.webp`) })
```

`ana` and `joao` are CKB addresses, and `anaSigner` is a wallet. `person` has a passkey, and `signWithPasskey` is the
function of [section 6 of the guide](../GUIDE.md#6-an-owner-with-only-a-passkey). The functions that use a canvas need a
browser, and the rest runs in Node too.

Sorus is on testnet only, and what you write is public for ever. The Cellula testnet wallet shows the badges of
the shard the package uses by default. The [guide](../GUIDE.md) has the rest.

The drawings in `art/` are part of this repository and have its licence.
