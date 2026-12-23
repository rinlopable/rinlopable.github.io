---
title: Divergence
category: crypto
solved: 2026-09-19
written: 2026-09-20
uid: solve:pebmrszrdujp
date: 2026-12-23
---

| **Deskripsi :**<br>Something diverged while loading a language model. Can you recover the missing material and finish the message?<br>**Author :** Eris |
|---|

**Penjelasan :**

As soon as we extracted the file, we got these:

![](./assets/picture-01.png)

I figured we should check the output.txt first to know the overall type of challenge we’re solving.

![](./assets/picture-02.png)

Ok cool, our goal is probably to recover → use it to decrypt ciphertext → flag

![](./assets/picture-03.png)

Alright cool, one thing that caught my attention is the numbers. Gpt helped me decode it and turns out each number is an ascii character, where if we decode the whole thing, it becomes : divergence-static-vault-v1. So basically

VAULT_SEED = bytes(\[...\])

is basically the same as

VAULT_SEED = b"divergence-static-vault-v1"

This is the secret material that we need to get the flag! Moving on to the program itself, the program does:

1.  Start with the flag
2.  Create a key fromVAULT_SEED
3.  Create a stream from key + nonce
4.  XOR the flag with the stream
5.  Print the flag

We just need to make a simple script for it and boom we got the flag!

solver.py

```
import base64
import hashlib 

VAULT_SEED = bytes([100,105,118,101,114,103,101,110,99,101,45,115,116,97,116,105,99,45,118,97,117,108,116,45,118,49])  # challenge material; not the flag
nonce = "RElWRVJHRU5DRQ=="
ciphertext = "Hi4ngIj6BFtxfB59F9p2SJXXRt02RyFP5ixtO580"

nonce1 = base64.b64decode(nonce)
ciphertext1 = base64.b64decode(ciphertext)

key = hashlib.sha256(VAULT_SEED).digest()
stream = hashlib.sha256(key + nonce1).digest()

plaintext = bytes( a ^ b for a, b in zip(ciphertext1, (stream * 4)[:len(ciphertext)]))

print(plaintext.decode())
```


**Flag :**

**HOLOGY9{d1vergence_p1ckl3_rce}**
