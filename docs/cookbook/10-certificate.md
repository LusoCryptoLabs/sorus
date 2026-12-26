# 10. A certificate

A diploma, a licence, a receipt: the document stays with the person, and the badge says you issued exactly that document.

The badge has the hash of the document. Put a random line in the document first, or somebody who knows the
person's name can guess what it says and try the hash:

```js
const encode = text => new TextEncoder().encode(text)
const diploma = encode(`Ana finished the course.\n${crypto.randomUUID()}\n`) // or the bytes of a PDF

const course = await sorus.create(signer, {
  name: 'Course', max: 500, bound: true, revocable: true, issue: [{ to: ana, content: ccc.hashCkb(diploma) }],
}).send()
```

Ana gives somebody the document and a proof, which is plain JSON:

```js
const proof = await sorus.proof(course.collection, 1)
```

They check it against a root they read themselves, and against the id of the course, which you publish on your site:

```js
function isGood(file, proof, root, id) {
  const proven = verify(proof, root)
  return proven?.badge.state === 'live' && proven.badge.collection === id && proven.badge.content === ccc.hashCkb(file)
}

const good = isGood(diploma, proof, await sorus.root(), course.collection) // true
const changed = isGood(encode('Ana finished it with honours.'), proof, await sorus.root(), course.collection) // false
```

If it was a mistake, cancel it, and a new proof says so:

```js
await sorus.revoke(signer, course.collection, 1).send()
const afterwards = isGood(diploma, await sorus.proof(course.collection, 1), await sorus.root(), course.collection) // false
```

## To know

- A proof is good until anybody uses the shard. Give a link that makes a new one, and not a file.
- It says you issued the document, and not that what it says is true.
- The document is not on the chain. If everybody loses it, the hash does not bring it back.
- Which owner got a certificate is public for ever. Do not put names in the collection.
