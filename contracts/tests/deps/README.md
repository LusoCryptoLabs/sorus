The two binaries that check signatures, from [ckb-auth](https://github.com/nervosnetwork/ckb-auth), MIT. They are the
bytes the tests run and the scripts look for, by the data hashes in section 7 of `SPEC.md`.

| File | On testnet | Source |
|---|---|---|
| `ckb-auth.bin`, for CKB keys | `0x12c569a258dd9c5bd99f632bb8314b1263b90921ba31496467580d6b79dd14a7`, output 0 | the bytes of that cell. We have not rebuilt them from a commit |
| `auth_libecc.bin`, for passkeys | `0x98df7ead4a08964a086d07fe04ee93a2fb91670616e1b42ae9f405db358d3586`, output 1 | `f81d03bf536349f754eef5e132650c2d7c022cfe`. A rebuild gives the same file but for the 20 bytes of its build id |
