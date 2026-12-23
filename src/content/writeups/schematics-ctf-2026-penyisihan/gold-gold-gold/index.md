---
title: gold-gold-gold
category: crypto
solved: 2026-10-25
written: 2026-10-26
challengeAuthor: noobforlife
date: 2026-12-23
uid: solve:ctbvxjpusvmt
---

> Welcome to Skin Roller. Everyone keeps pulling blues, can you beat the system and claim the gold?

## Penjelasan

I looked at the desc & my first thought was maybe this is some kind of gacha/rng chall? Who knows maybe we have to predict a lucky roll to get a rare thing? I didnt know what to look for yet so i tried doing the nc, extraction and all, i opened the chall file and atp jujur ak blm ngerti semua isi codenya so i tried looking for the part that controls the reward first and then i saw this:

```py
SUFFIX = b"|ITEM:P250|TIER:BLUE"
```

Soo, the item is literally hardcoded into P250 and the tier is always blue lmaoo, The normal unbox flow doesn't randomly pick a GOLD item. So my initial idea about predicting the RNG wasn't really going anywhere. We needed to mess with how the game checks the ticket, not with the drop chance. While reading the code, i found that the server puts together 3 things:

```py
CASE_ID = os.urandom(2).hex()
HEADER = f"BOX:{CASE_ID}|OPEN:".encode()
SUFFIX = b"|ITEM:P250|TIER:BLUE"
raw = pad(HEADER + tag + SUFFIX, 16)
```

Ook basically the server makes a text ticket like this:

```text
BOX:b013|OPEN:REGINA|ITEM:P250|TIER:BLUE
```

The BOX part stores the current case ID, OPEN contains our player tag, and the last two fields say which item and tier we got. The \| symbol separates the fields, and : separates a field name from its value. So ITEM:P250 basically means “ITEM equals P250”.  I noticed we could type our own player tag in menu 1. For a second I thought: can I just send \|ITEM:KNIFE\|TIER:GOLD as my name? But then I found the validation:

```py
if len(tag) > 64 or b"|" in tag or b":" in tag:
    print("[-] Invalid player tag format: '|' and ':' are forbidden")
```

Bruhh the exact separators we’d need are forbidden, so direct injection doesn’t work. Then menu 2 takes a ticket, decrypts it, and checks:

```py
if params.get(b"BOX") != CASE_ID.encode():
    print("[-] Expired or mismatched case seed!")
if params.get(b"ITEM") == b"KNIFE" and params.get(b"TIER") == b"GOLD":
    print("[+] GOLD GOLD GOLD")
    print(f"[+] Flag: {FLAG}")
```

So at least the objective was clear now: somehow make the server read a ticket with the same case ID, ITEM=KNIFE, and TIER=GOLD. The problem was, the ticket wasn't sent as normal readable text. Deepweek did pointed out ecb, this line in the chall.py turned out to be the important one:

```py
ticket = AES.new(KEY, AES.MODE_ECB).encrypt(raw)
```

I asked DeepSeek to explain the code and It told me that this looked like an AES-ECB cut-and-paste problem. That sounded useful, but I still didn't get how it could help if we didn't have the secret key. The basics I needed were pretty simple. Plaintext is the readable ticket, ciphertext is the encrypted version, and AES is the algorithm that transforms one into the other using a secret key. The program generates that key using os.urandom(16), so we don't know it. AES works with 16-byte blocks. For the ASCII text in our ticket, one character is one byte. If a message is longer than 16 bytes, it gets split into several 16-byte chunks. The last chunk gets extra bytes called padding if needed. The weird part is ECB mode: every 16-byte block gets encrypted independently. So if we ask the server for multiple legitimate tickets, we can take an encrypted block from ticket A and another from ticket B, then place them next to each other. When the server decrypts the combined ciphertext, each block still decrypts to its original text. This doesn't automatically create a valid ticket. It just means the blocks can be moved around without knowing the AES key. Whether the resulting text makes sense is a separate problem.

Hmm, So instead of trying to crack AES, maybe we can get the server to encrypt useful text pieces for us and rearrange those pieces? That's what DeepSeek meant by an encryption oracle: menu 1 will encrypt a message containing the player tag we choose and hand back the result! But then I had another question: how do we get KNIFE and GOLD into the right places if \| and : aren't allowed in our tag? Deepseek pointed out this line from redeem:

```py
params = dict(part.split(b":", 1) for part in pt.split(b"|"))
```

I needed to understand it before going any further. First, split(b"\|") breaks the ticket into separate fields. Then split(b":", 1) splits each field into a key and value. Finally, dict(...) stores those key/value pairs. The funny thing is, if the same key appears twice, Python keeps the last one. For example:

```text
ITEM:P250|TIER:GOLD|ITEM:KNIFE
```

ends up effectively as:

```text
{b"ITEM": b"KNIFE", b"TIER": b"GOLD"}
```

WAITTT. So we don't even need to remove every ITEM:P250! If we can put ITEM:KNIFE after it, the parser will overwrite the old item. That's a lot more manageable. Still, the server requires each \|-separated piece to contain a :. Randomly sticking blocks together might create a broken field and get rejected. Also, the BOX value has to match the seed from the same connection.

So far we had an idea, not a payload. I kept asking DeepSeek things like: okay, if ECB blocks can be rearranged, how do we make the words land at the beginning or end of a block? And what happens to the unwanted bytes around them?

![chat DeepSeek: cara nentuin panjang tag dan block ciphertext yang diambil](./assets/01.png)

DeepSeek explained that the plaintext is arranged like this:

```py
HEADER (14 bytes) + player tag (T bytes) + SUFFIX (20 bytes)
```

The 14-byte header comes from:

```text
BOX:      4 bytes
b013      4 bytes
|OPEN:    6 bytes
-----------------
          14 bytes
```

Since an AES block holds 16 bytes, the first block has 2 bytes left for our tag. So with tag AA:

```text
Block 0: BOX:b013|OPEN:AA
Block 1: |ITEM:P250|TIER:
Block 2: BLUE + padding
```

this actually made sense to me. changing the length of our tag moves the fixed suffix left or right across 16-byte boundaries. We can't type \| or :, but the server's suffix already contains them. We can make those characters appear in useful positions by controlling the bytes before them.

DeepSeek gave an offset formula too:

```text
block_number = offset // 16
position_inside_block = offset % 16
```

// gives the whole-number division result, while % gives the remainder. A remainder of zero means we land exactly at the start of a new block.

For example, \|ITEM: is 6 bytes long. It begins after 14 + T bytes, so it ends at 20 + T. If we want it to end exactly at a block boundary, we need:

```text
(20 + T) % 16 == 0
```

One value that works is T=12. That gives us a block ending in \|ITEM:. Now we have a potential spot to attach KNIFE later.

But I was still stuck on the awkward part: if a block begins with KNIFE, what happens to the rest of its 16 bytes? Won't the server read something like KNIFExxxxxxxxxxx, instead of exactly KNIFE? Same question for GOLD. That was the next part of the discussion.

Instead of sitting there manually guessing block orders, I asked DeepSeek to help make a Python solver. At first, it suggested collecting lots of ciphertext blocks and using DFS (depth-first search) to try different orders. Think of DFS as trying one path, going deeper, and backing up if it fails. It sounded reasonable because we could simulate the decrypted plaintext locally, since we knew what plaintext produced every encrypted block. But the number of combinations grows really fast.

I ran an earlier DeepSeek solver on Kali, and it printed:

```text
[*] CASE_ID = b013
[*] unique blocks: 101
[*] useful=24 last=24 headers=3
```

And then it just… sat there lol. I thought maybe the remote server was slow. But the tickets had already been collected; it was busy trying block combinations on my own machine. We talked about why it was slow. Searching millions of random block orders was a lot of work, and slicing candidate lists could also throw away exactly the blocks we needed. We tried revising the search to make it smarter instead of just increasing the limit.

![chat DeepSeek: minta cara yang lebih efisien daripada ribuan request](./assets/02.png)

And it finally gave the code that we needed :\]

## Solver

```py title="solver.py"
#!/usr/bin/env python3
import socket, re, sys, itertools
try:
    from Crypto.Util.Padding import pad, unpad
except ImportError:
    from Cryptodome.Util.Padding import pad, unpad

HOST, PORT = "103.152.242.90", 6969
SUFFIX = b"|ITEM:P250|TIER:BLUE"

class Conn:
    def __init__(s,h,p):
        s.s=socket.create_connection((h,p)); s.buf=b""
    def ru(s,tok):
        while tok not in s.buf:
            c=s.s.recv(4096)
            if not c: raise EOFError
            s.buf+=c
        i=s.buf.index(tok)+len(tok); o,s.buf=s.buf[:i],s.buf[i:]; return o
    def sl(s,d): s.s.sendall(d+b"\n")

def get_case_id(c):
    c.ru(b"Seed: "); l=c.ru(b"\n")
    return re.search(rb"([0-9a-f]{4})", l).group(1).decode()

def get_ticket(c, tag):
    c.ru(b">> "); c.sl(b"1")
    c.ru(b"Player Tag (hex): "); c.sl(tag.hex().encode())
    l=c.ru(b"\n")
    return bytes.fromhex(re.search(rb"Drop Ticket: ([0-9a-f]+)", l).group(1).decode())

def redeem(c, blocks):
    c.ru(b">> "); c.sl(b"2")
    c.ru(b"Drop Ticket (hex): "); c.sl(b"".join(blocks).hex().encode())
    return c.ru(b">> ")

# ---- tag set minimal ----
def needed_tags():
    t = [b"A"*n for n in (2, 8, 12, 14, 18)]
    t += [b"XXKNIFE", b"XXKNIFE" + bytes([11])*11]
    t += [b"XXGOLD",  b"XXGOLD"  + bytes([12])*12]
    return t

def main():
    c = Conn(HOST, PORT)
    case_id = get_case_id(c); case_enc = case_id.encode()
    header = f"BOX:{case_id}|OPEN:".encode()
    print(f"[*] CASE_ID = {case_id}")

    # 1) harvest minimal
    block_map = {}   # plaintext_block -> ciphertext_block
    for tag in needed_tags():
        pt = pad(header + tag + SUFFIX, 16)
        ct = get_ticket(c, tag)
        for i in range(0, len(pt), 16):
            block_map[pt[i:i+16]] = ct[i:i+16]
    print(f"[*] harvested {len(block_map)} unique blocks with {len(needed_tags())} reqs")

    # 2) kategorisasi blok yang berguna
    useful = []
    for p, ct in block_map.items():
        if any(x in p for x in (b"KNIFE", b"GOLD", b"|ITEM:", b"|TIER:", b"|OPEN:", b"BOX:", b"P250", b"BLUE")):
            useful.append((p, ct))
    header_blocks = [(p, ct) for p, ct in useful if p.startswith(b"BOX:" + case_enc)]
    last_blocks  = [(p, ct) for p, ct in block_map.items()
                    if (lambda n: 1 <= n <= 16 and p[-n:] == bytes([n])*n)(p[-1])]
    # batasi supaya DFS manageable
    useful = useful[:30]
    last_blocks = last_blocks[:15]
    print(f"[*] useful={len(useful)} last={len(last_blocks)} header={len(header_blocks)}")

    # 3) parser + checker
    def ok(pt):
        try: up = unpad(pt, 16)
        except Exception: return False
        try:
            d = {}
            for part in up.split(b"|"):
                kv = part.split(b":", 1)
                if len(kv) != 2: return False
                d[kv[0]] = kv[1]
        except Exception: return False
        return (d.get(b"BOX") == case_enc and
                d.get(b"ITEM") == b"KNIFE" and
                d.get(b"TIER") == b"GOLD")

    def prefix_ok(pt):
        # semua part yang sudah ditutup '|' harus punya ':'
        parts = pt.split(b"|")
        return all(b":" in p for p in parts[:-1])

    # 4) konstruksi spesifik dulu (urutan yang paling mungkin)
    item_enders   = [(p,ct) for p,ct in useful if p.endswith(b"|ITEM:")]
    knife_starters= [(p,ct) for p,ct in useful if p.startswith(b"KNIFE")]
    gold_starters = [(p,ct) for p,ct in useful if p.startswith(b"GOLD")]
    pipe_starters = [(p,ct) for p,ct in useful if p.startswith(b"|")]
    print(f"[*] item_enders={len(item_enders)} knife={len(knife_starters)} "
          f"gold={len(gold_starters)} pipe={len(pipe_starters)}")

    # coba beberapa pola tangan dulu
    patterns = []
    for h in header_blocks:
        for ie in item_enders:
            for ks in knife_starters:
                for gs in gold_starters:
                    for ps in pipe_starters:
                        for lb in last_blocks:
                            # ...ITEM: KNIFE... GOLD... | ... padding
                            patterns.append([h[1], ie[1], ks[1], gs[1], ps[1], lb[1]])
                            # ...ITEM: KNIFE... | GOLD... padding
                            patterns.append([h[1], ie[1], ks[1], ps[1], gs[1], lb[1]])

    for seq in patterns:
        # reconstruct plaintext untuk cek lokal
        pt = b""
        # we don't know plaintext from ciphertext alone, so track in parallel
        # — rebuild from block_map reverse
        rev = {v: k for k, v in block_map.items()}
        try:
            pt = b"".join(rev[b] for b in seq)
        except KeyError:
            continue
        if ok(pt):
            print("[+] Specific construction matched!")
            print(redeem(c, seq).decode(errors="replace"))
            return

    # 5) DFS lokal (gratis — nggak nembak server)
    print("[*] Specific failed, local DFS...")
    sys.setrecursionlimit(100000)
    MAX_DEPTH = 7; MAX_NODES = 2_000_000
    nodes = [0]; found = [None]

    def dfs(seq, pt, depth):
        if found[0]: return
        nodes[0] += 1
        if nodes[0] > MAX_NODES: return
        for lb in last_blocks:
            if ok(pt + lb[0]):
                found[0] = seq + [lb]; return
        if depth <= 0: return
        for p, ct in useful:
            npt = pt + p
            if not prefix_ok(npt): continue
            dfs(seq + [(p, ct)], npt, depth - 1)
            if found[0]: return

    for h in header_blocks:
        if not prefix_ok(h[0]): continue
        dfs([h], h[0], MAX_DEPTH)
        if found[0]: break

    if found[0]:
        print(f"[+] Found! ({nodes[0]} nodes, no extra server hits)")
        for p, _ in found[0]: print("   ", p)
        print(redeem(c, [ct for _, ct in found[0]]).decode(errors="replace"))
    else:
        print(f"[-] Not found ({nodes[0]} nodes). Kemungkinan server beda dari kode.")

if __name__ == "__main__":
    main()
```

Flag : SCH26{ju5t_0n3_m0r3_c4s3_br0_1t5_g0nn4_b3_g0ld_6969}
