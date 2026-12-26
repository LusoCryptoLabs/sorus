# 7. Four for one

<img src="pictures/07.webp" width="300" alt="A picture cut in four pieces">

People collect four different pieces, trade the ones they have twice, and hand in a set for the whole picture. The set is used up:
the four go and the new one comes in the same transaction, or nothing happens.

The pieces are `revocable`, because it is you who takes them in:

```js
const kind = n => Uint8Array.from({ length: 32 }, (_, i) => (i ? 0 : n)) // the first byte says which piece it is
const owner = passkeyOwner(person.publicKey)

const pieces = await sorus.create(signer, {
  name: 'Pieces', max: 400, revocable: true, about: { rules: 'hand in 1, 2, 3 and 4 for the whole picture' },
  issue: [...[1, 2, 3, 3].map(n => ({ to: owner, content: kind(n) })), { to: ana, content: kind(4) }],
}).send()
const whole = await sorus.create(signer, { name: 'The whole picture', max: 100 }).send()
```

This person has piece 3 twice and no 4. Ana has the 4, and they swap, both or neither:

```js
const wanted = await sorus.text('swap', pieces.collection, 4, { for: { number: 5 } })
await sorus.swap(anaSigner, wanted, await signWithPasskey(wanted.text, person)).send()
```

To hand in a set, the person signs a text of yours, so that nobody can do it for them:

```js
const numbers = [1, 2, 3, 5]
const question = `Hand in pieces ${numbers.join(', ')} for the whole picture. ${crypto.randomUUID()}`
const answer = await signWithPasskey(question, person) // in the page
```

Your server wrote the question and takes each one once. It does the exchange:

```js
async function exchange(numbers, who) {
  return sorus.act(signer, state => {
    const from = state.collection(pieces.collection), to = state.collection(whole.collection)
    const set = numbers.map(n => state.badge(pieces.collection, n))
    if (!set.every(b => ccc.hexFrom(b.owner) === who)) throw new Error('these pieces are not all yours')
    if (set.map(b => b.content[0]).sort().join() !== '1,2,3,4') throw new Error('a set is one of each')
    return { acts: [...set.map(b => raw.act.revoke(b, from)), raw.act.issue(to, [{ to: ccc.bytesFrom(who), content: kind(0) }])] }
  }).send()
}

const who = whoSigned(question, answer) // add { host: 'your.domain' } in your site
if (who) await exchange(numbers, who)
```

## To know

- People trust you to give the whole for the set. The scripts make this transaction all or nothing, and do not make you send
  it. `revocable` also lets you cancel a piece for nothing, and an app should show that.
- `exchange` looks at the pieces as it builds the transaction, and again if somebody else goes first. If a piece changed hands
  in between, it stops.
- Up to 32 actions fit in a transaction, so a set can have up to 31 pieces.
- The whole can have a picture of its own, as in [recipe 1](01-picture.md): write it once in a collection of parts, as in
  [recipe 3](03-parts.md).
