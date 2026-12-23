---
title: Awful Encryption Standard
category: crypto
solved: 2026-12-05
written: 2026-12-06
challengeAuthor: SleepyBanana
date: 2026-12-23
---

| **Deskripsi :**<br>Super very awful. But it is so secure that even the key is not enough to decrypt message.<br>nc chall.ctf.arkavidia.com 8888<br>Notes: The flag content you must find is a hex string, once you found it just wrap it in ARKAV{}.<br>**Author :** SleepyBanana |
|---|

**Penjelasan :**

Okee so awalnya ak buka source challnya dulu buat ngerti sbnrnya enc schemenya ini ngapain. There were multiple cipher files and honestly i was a bit confused? Karna somehow outputnya bkn cmn hasil enc dri 1 cipher aja. Pas liat bagian enc di [chall.py](http://chall.py), i found this:

![](./assets/picture-01.png)

Okay so after asking gpt, ternyata cipher1 nih nerima pt trs ngehasilin 2 output, ct1 ama ct2. Sehabis itu ct1 masuk ke cipher2 buat ngehasilin ct3. Tp yg dikirim ke kita ternyata cmn ct2 \|\| ct3. Laah berarti ct1 dipake ditengah proses enc, tp malah ga dikasi ke kita dong? I asked gpt to explain this flow first, smpe akhirnya lumayan kebayang sama hubungan antara ke3 ciphertext ituu

![](./assets/picture-02.png)

Nah next ak coba liat operation di cipher2. Strukturnya agak mirip AES sih karna ada sb, sr, mc, sama rk. Tp karna ini custom cipher, i couldn’t js assume everythign worked exactly like standard aes. Pas liat sboxnya ak sempet mikir oh its affine, so ak tnya gpt lagiii buat mastiin. And basically an XOR affine transformation can be written as:

$$
E(x)=L(x)\oplus M
$$

L(X) tuh bagian linear dri enc, meanwhile M tuh mask yg bergantung di key & other parameters. SBOX yg affine thd xor tuh:

$$
S(a\oplus b)=S(a)\oplus S(b)\oplus S(0)
$$

Kalo sboxnya pnya sifat ini + sr & mc yg linear, and rk yg cmn nambahin mask lewat xor, then the whole cipher2 can be treated as an affine transformation. Awalnya tuh gpt sempet jelasin sihh affine with contoh perkalian mod 256, which wasn’t exactly the xor property we needed.. So itu blm cukup sebagai bukti. Anddd bagian analisis sbox ini emg banyak dibandu gpt + sifat affine td tuh nantinya dipake di script recovery kitaa

![](./assets/picture-05.png)

Another thing yg caught my attention tuh bagian random seed

![](./assets/picture-06.png)

At first ak mikir, oh so randomnya based on timeee jd bisa kt predict dongg? But then gpt pointed out that the seed also depends on the master key → secret :( jd tau timestamp doang blm tentu cukup buat ngehasilin seq random yg sama. Tapiiii kalo misal masterkeynya ttp & 2 enc nya terjadi pada bucket waktu yg sama, so seednya jg sama dong??? Ini yg bkin ak mulai paham why time bucket is important. Cipher tuh pake init_time // 5, jd bbrp detik yg berada dlm 1 interval lima detik akan menghasilkan nilai bucket yg sama! I wanted to use this property to compare an encryption with a known key against the flag-related enc, without changing the time dependent parameters.

![](./assets/picture-07.png)

Di connectionnya nya sendiri ada bbrp menu, tp kt fokus ke opt 1 and 3

- Option 1 lets us enc a pt using our chosen key,
- Opt 3 tuh ngehasilin clue dari proses enc using the secret key

Ak minta gpt buat bikinin script buat ngejalanin opt 1 trs lgsg opt 3. For opt 1 kt pilih key & pt nol:

KEY = "00000000000000000000000000000000"

PT = "00000000000000000000000000000000"

Tp ada detail timing yg sempet bikin ribett. Initially gpt nyatet timestamp di awal script, pdhl ak maunya waktu dicatet tepat sblm req opt 1 and 3 dikirim, nah dri source tuh waktu serve ternyata dihitung sebagai detik sejak tengah malem w timezone UTC+13, bkn unix timestamp biasa. Akhrinya script disesuaiin trs nampilin Same bucket: T/F.

Well this didn’t magically guarantee identical server timing, but at least we could check whether the requests were expevted to fall within the same 5s bucket. One of the output we got itu:

`[OPT1] timestamp=80059 bucket=16011`

```
[OPT3] timestamp=80059 bucket=16011
Same bucket: True
```

Nah skrg ke opt 3. Instead of returning the ciphertext directly, the server gave us a huge int called clue. Turns out the ori 32 byte output had been passed thru a custom scrambling func. Di situ tuh ada 8 32 bit words yg dicampur pake xor, mod add, rot, etc. at first keliatanya emg agak rumit sih. Tp operation itu bs dibalikkk as long as urutannya jg dibalik dri operation terakhirr. So i asked gpt to help write an unscramble func! After scriptnya jalan, kt berhasil dpt 2 bagian ciphertext: Unscrambled = CT2 \|\| CT3

To verify, hasil itu kt masukkin lg ke fungsi scramble, and this is one of the experiment:

`CT2: db0136168560a4548b605e6046972a22`

```
CT3: 66f2a7d9fa07317c7c518cd172536fe6

Verification: PASS
```

Okee cool, not we had ct2 and ct3. Tp masalah nya tuh ct1 dimana cokkk?? And turns out this is where the addine property in cipher2 finally became useful. Kalo cipher2 pnya bentuk E(x) = L(x) XOP M, then we can recover its linear part by enc 2 inputs locally using the same key & time bucket!

Di script, kt ngitung:

`local_zero = cipher_for_mask.encrypt(bytes(16))`

```
local_ct1 = cipher_for_mask.encrypt(ct1_local)

linear = xor(local_ct1, local_zero)
mask_cipher2 = xor(server_ct3, linear)
```

Nah knp harus XOR 2 hasil enc lokal? Well bc both contain the same local mask! When we xor them, the mask cancels itself out:

$$
E(x)\oplus E(0)=L(x)
$$

Jd kt bisa dapetin L(x) tanpa tau secret mask! Nah ct1 local disini tuh kt dapetin dengan cara ngejalanin cipher1 with a known zero key & pt tadiii. From opt1 jg kt pnya ct3 server yg berkaitan with that input! Nah karna bagian linearny udh tau, kt tinggal XOR with ct3 server buat recover mask cipher2 yg dipake serverrr. Mask ini tuh nanti dipake buat nyesuaiin ct3 dari opt3, jd fungsi decrypt cipher2 lokal bs dipake buat dapet ct1 yg sblmnya kt gatauuuu. Finally kt pnya ct1 and ct2 dari clue flag!

Nah next baru lanjut ke cipher1. Dari sourcenya, ct2 tuh ternyata dihasilin dari 4x DES enc thd suatu internal state. Yg menarik tuh, DES keynya bkn kunci rahasia independentt, tp dibentuk dri waktu : m = init_time // 13337

So we weren’t trying to crack DES itself ! since the key derivation was known & timebased, we could reconstruct the DES key for the corresponding enc time. Kalo ct2 dihasilin with DES enc 4x, tinggal decrypt 4x jg buat ngembaliin state sebelumnya! Sehabis state itu didapetin, kt proses lg pake sb ama sr. nah karna ct1 itu hasil xor antara transformed xor state and final round mask, kt bs recover mask ituu

$$
\text{mask}=ct1\oplus SR(SB(S))
$$

Where s is the state recovered after reversing DES! Ak mnta gpt buat bantu bkin script sesuai urutan gini: decrypt DES 4x, recover state, apply SB dan SR, trs XOR with ct1 & akhrinya kt dapett 1 final round mask: e64a3fd81808766450ed9396015ec868

But what do we do with 1 mask? Waktu inspect cipher3, kt nemu kl initial statenya tuh pake constant yg sama kaya chacha20:

![](./assets/picture-10.png)

With key 32 byte & IV 12 byte, statenya isi 16 words, masing2 4 byte. This gave us a 64byte state. Cipher3 tuh ngelakuin 10x chachalike transformation, trs ngembaliin hasilnya sebagai 64byte stream. Tp pas liat cara cipher1 pake stream itu, yaa ternyata dia gamake semuanya sekaligusss

![](./assets/picture-11.png)

Ohoho so row nya cmn bisa nilai 0, 1, 2 or 3. So cipher1 milih salah 1 dari 4 potongan 16 byte di keystream 64 byte itu, so basically:

- stream\[0:16\] → chunk 0
- stream\[16:32\] → chunk 1
- stream\[32:48\] → chunk 2
- stream\[48:64\] → chunk 3

Nahh one of the mask we recover td itu salah 1 dri chunk ituu. Kl misal bs dapet keempatnya, kt tuh bakal pnya all 64byte stream. Mslh urutannya mah bs nantian ajaa

![](./assets/picture-12.png)

Yaudaaa ak suru gpt buat bikini script to automate this! Nah awalnya semua proses dri td tuh masih kepisah:

![](./assets/picture-13.png)

Jujur cape kl ngejalanin 1 1 trs nyalin outputnya and shi, so i suru gpt buat gabungin tp of course things weren’t that smooth lmaooo. Yauda deh setelah perbaikan yada yada, eventually pipelinenya udh bs ngerjain semua tahap recovery dlm 1 run and kt berhasil dpt 4 mask unik:

`MASK 1: 4e8de28019b37b460834b2fe5538cbce`

```
MASK 2: 233b87fabcb4268cbfccbd60ae5ed44a
MASK 3: e64a3fd81808766450ed9396015ec868
MASK 4: 02c697164458a83af8a4e7a76e15b3c4
```



Okay cool we now had 4 chunks, each 16 bytes long. Combined they should form the 64 byte keystream from cipher3. But we still dont know their original order. Karna cmn ada 4 chunk total kemungkinan susuunnya tuh 4! = 24. So gpt did it again, i asked to make a script that tried all 24 permutations then inverses cipher3 for each candidate stream

![](./assets/picture-14.png)

Nah after this sbnrnya chatgpt make chacha20 standar, including feed forward addition. Karna itu, ak kasi potongan fungsi cipher3 yg diperluin and baru deh keliatan perbedaan penting dari chacha20 standar! Cipher3 tuh make operasi add mod, XOR, and rotate di quarter roundnya. Semua operasinya ini reversible. Makanya yg bkin chall nya nih vuln yaa grgr hilang feed forward additionnya! Thats why output 64 byte nya bisa lgsg diproses lewat inverse rounds buat dapetin initial state. And for every permutations, kt jalanin inverse 10 iteration. After that forward transform dijalanin lg buat mastiin stream yg dihasilin cocok sm stream kandidat sblmnya & nemu 1 yg valid:

`Permutation (0, 2, 1, 3): PASS`

```
RECOVERED KB:
5e95b20b21c7b8c7bd48de15c305ca10
a2e178258326c0e23e6e1ef7fd6bd4e7

RECOVERED IV:
33af49c4a24fb10a5070b131

COUNTER: 1
FORWARD VALIDATION: PASS

Total valid permutations: 1
```



Nicee berhasil recover kb sepanjang 32 byte, tp ternyata kb nih blm master key asliii huft so i lanjut cek key expansion cipher1. Dri sourcenya, cipher1 nerima master key 16 byte yg kemudian di expand jadi 88 words. Masing2 isinya 4 byte. Master key tuh awalnya w0 sampe w3. Sedangkan kb yg dipake cipher3 itu ternyata asal nya dari 8 words terakhir, w80 sampe w87. Kok tau? Karna final round cipher1 manggil fungsi round key w round_keys\[80:84\] & round_keys\[84:\]. 2 bagian itu digabung jd 32 byte KB.

So if we could reverse the key expansion starting from the last 8 words, we should be able to recover the ori master key! Rumus expansionnya pake xor, sbox, and rcon. Karna xor reversible, kt bs pake word yg udh ditauin buat ngitung word sebelumnya. Simplenya:

$$
W[i]=W[i-4]\oplus T(W[i-1])
$$

Jadi buat reverse:

$$
W[i-4]=W[i]\oplus T(W[i-1])
$$

Ak mnta gpt buat bikinin script to reverse sampe w0-w3, and:

`RECOVERED MASTERKEY:`

```
33666464303933333064313365323336

Expanded key size: 352
Total words: 88

KB MATCH: True
All 88 words match: True

MASTERKEY VALIDATED:
33666464303933333064313365323336
```



Dapett and the recovered mk could regenerate all 88 expanded words, including the exact kb obtained from cipher3. Sehabis itu, masterkeynya ditampilin lg as hex bytes, and then decode to ascii and we got 3fdd09330d13e236 :))

| solver.py |
|---|
| \#!/usr/bin/env python3<br>from pwn import \*<br>from datetime import datetime, timezone, timedelta<br>from itertools import permutations<br>from hashlib import md5<br>from Crypto.Util.number import bytes_to_long<br>from Crypto.Cipher import DES<br>from Crypto.Util.number import long_to_bytes as des_long_to_bytes<br>from cipher1 import Cipher as Cipher1<br>from cipher1 import SBOX, RCON<br>from cipher2 import Cipher as Cipher2<br>import re<br>import time<br>\# ============================================================<br>\# CONFIG<br>\# ============================================================<br>HOST = "chall.ctf.arkavidia.com"<br>PORT = 8888<br>TIMEOUT = 5<br>KEY = "00000000000000000000000000000000"<br>PT = "00000000000000000000000000000000"<br>TZ = timezone(timedelta(hours=13))<br>MASK32 = 0xffffffff<br>SAMPLES = 4<br>CONSTANTS = \[<br>0x61707865,<br>0x3320646e,<br>0x79622d32,<br>0x6b206574,<br>\]<br>COUNTER = 1<br>\# ============================================================<br>\# TIMESTAMP BUCKET<br>\# ============================================================<br>def get_bucket():<br>now = datetime.now(TZ)<br>init_time = int(<br>(<br>now<br>- datetime.combine(<br>now.date(),<br>datetime.min.time(),<br>tzinfo=TZ<br>)<br>).total_seconds()<br>)<br>return init_time, init_time // 5<br>def wait_for_unused_bucket(used_buckets):<br>while True:<br>init_time, bucket = get_bucket()<br>if bucket not in used_buckets:<br>return init_time, bucket<br>remaining = 5 - (init_time % 5)<br>print(<br>f"\[\*\] Bucket {bucket} already used. "<br>f"Waiting {remaining}s..."<br>)<br>time.sleep(max(1, remaining))<br>\# ============================================================<br>\# PARSE SERVER OUTPUT<br>\# ============================================================<br>def parse_hex_blocks(text):<br>cleaned = re.sub(r"(?i)0x", "", text)<br>runs = re.findall(<br>r"(?i)(?:\[0-9a-f\]{32,})",<br>cleaned<br>)<br>if not runs:<br>raise ValueError(<br>"Tidak menemukan ciphertext hex 16-byte+ "<br>"di output Option 1"<br>)<br>return b"".join(bytes.fromhex(x) for x in runs)<br>def parse_option3_clue(text):<br>nums = re.findall(r"\b\d{30,}\b", text)<br>if nums:<br>return int(nums\[-1\])<br>hexes = re.findall(<br>r"(?i)\b(?:0x)?\[0-9a-f\]{64}\b",<br>text<br>)<br>if hexes:<br>return int(hexes\[-1\].replace("0x", ""), 16)<br>raise ValueError(<br>"Tidak menemukan clue integer/hex dari Option 3"<br>)<br>\# ============================================================<br>\# REMOTE SAMPLE COLLECTION<br>\# ============================================================<br>def fetch_sample(sample_no, used_buckets):<br>while True:<br>target_time, target_bucket = wait_for_unused_bucket(<br>used_buckets<br>)<br>print(<br>f"\n\[SAMPLE {sample_no}\] "<br>f"target timestamp={target_time} "<br>f"bucket={target_bucket}"<br>)<br>io = remote(HOST, PORT)<br>io.timeout = TIMEOUT<br>try:<br>io.recvuntil(b"Option:", timeout=TIMEOUT)<br>\# Timestamp immediately before OPT1<br>t1, b1 = get_bucket()<br>if b1 in used_buckets:<br>print(<br>f"\[!\] OPT1 bucket {b1} already used. "<br>"Reconnect and retry."<br>)<br>continue<br>print(<br>f"\[SAMPLE {sample_no}\] "<br>f"OPT1 timestamp={t1} bucket={b1}"<br>)<br>io.sendline(b"1")<br>io.sendlineafter(<br>b"Key (hex):",<br>KEY.encode(),<br>timeout=TIMEOUT<br>)<br>io.sendlineafter(<br>b"Plaintext (hex):",<br>PT.encode(),<br>timeout=TIMEOUT<br>)<br>out1 = io.recvuntil(<br>b"Option:",<br>drop=True,<br>timeout=TIMEOUT<br>).decode(errors="replace")<br>used_buckets.add(b1)<br>print("===== OPTION 1 =====")<br>print(out1)<br>opt1 = parse_hex_blocks(out1)<br>\# Timestamp immediately before OPT3<br>t3, b3 = get_bucket()<br>print(<br>f"\[SAMPLE {sample_no}\] "<br>f"OPT3 timestamp={t3} bucket={b3}"<br>)<br>io.sendline(b"3")<br>out3 = io.recvuntil(<br>b"Option:",<br>drop=True,<br>timeout=TIMEOUT<br>).decode(errors="replace")<br>used_buckets.add(b3)<br>print("===== OPTION 3 =====")<br>print(out3)<br>clue = parse_option3_clue(out3)<br>same_bucket = (b1 == b3)<br>print(<br>f"\[SAMPLE {sample_no}\] "<br>f"SAME BUCKET: {same_bucket}"<br>)<br>return {<br>"opt1": opt1,<br>"clue": clue,<br>"init_time": t1,<br>"bucket1": b1,<br>"bucket3": b3,<br>"valid": same_bucket,<br>}<br>except Exception as e:<br>print(f"\[!\] Sample error: {e}")<br>time.sleep(1)<br>finally:<br>io.close()<br>\# ============================================================<br>\# CLUE SCRAMBLE / UNSCRAMBLE<br>\# ============================================================<br>def scramble(clue_bytes):<br>rotate = lambda val, shift: (<br>((val \<\< shift) \| (val \>\> (32 - shift)))<br>& MASK32<br>)<br>split = lambda val: \[<br>(val \>\> (i \* 32)) & MASK32<br>for i in range(4)<br>\]<br>combine = lambda val: sum(<br>w \<\< (i \* 32)<br>for i, w in enumerate(val)<br>)<br>x = bytes_to_long(clue_bytes\[:16\])<br>y = bytes_to_long(clue_bytes\[16:\])<br>w = split(x) + split(y)<br>for i in range(4):<br>a, b = i, i + 4<br>w\[a\] = (w\[a\] + w\[b\]) & MASK32<br>w\[b\] = rotate(w\[b\] ^ w\[a\], 7)<br>w\[a\] = (w\[a\] ^ (w\[b\] \* w\[b\])) & MASK32<br>w\[a\] = rotate(w\[a\], 13)<br>for i in range(4):<br>a, b = i, 7 - i<br>w\[a\] = (w\[a\] + w\[b\]) & MASK32<br>w\[b\] = rotate(w\[b\] ^ w\[a\], 19)<br>return combine(w)<br>def unscramble(clue):<br>def ror(x, n):<br>return (<br>(x \>\> n) \| (x \<\< (32 - n))<br>) & MASK32<br>w = \[<br>(clue \>\> (32 \* i)) & MASK32<br>for i in range(8)<br>\]<br>for i in reversed(range(4)):<br>a, b = i, 7 - i<br>old_b = ror(w\[b\], 19) ^ w\[a\]<br>old_a = (w\[a\] - old_b) & MASK32<br>w\[a\], w\[b\] = old_a, old_b<br>for i in reversed(range(4)):<br>a, b = i, i + 4<br>temp = ror(w\[a\], 13)<br>summed = temp ^ (<br>(w\[b\] \* w\[b\]) & MASK32<br>)<br>old_b = ror(w\[b\], 7) ^ summed<br>old_a = (summed - old_b) & MASK32<br>w\[a\], w\[b\] = old_a, old_b<br>x = sum(<br>w\[i\] \<\< (32 \* i)<br>for i in range(4)<br>)<br>y = sum(<br>w\[i + 4\] \<\< (32 \* i)<br>for i in range(4)<br>)<br>return (<br>x.to_bytes(16, "big")<br>+ y.to_bytes(16, "big")<br>)<br>\# ============================================================<br>\# XOR<br>\# ============================================================<br>def xor(a, b):<br>if len(a) != len(b):<br>raise ValueError(<br>f"XOR length mismatch: {len(a)} != {len(b)}"<br>)<br>return bytes(<br>x ^ y<br>for x, y in zip(a, b)<br>)<br>\# ============================================================<br>\# RECOVER CIPHER2 MASK<br>\# ============================================================<br>def recover_mask_cipher2(opt1, init_time):<br>if len(opt1) \< 32:<br>raise ValueError(<br>f"Option 1 output cuma {len(opt1)} byte"<br>)<br>server_ct3 = opt1\[16:32\]<br>ct1_local, \_ = Cipher1(<br>bytes(16),<br>init_time<br>).encrypt(bytes(16))<br>cipher_for_mask = Cipher2(<br>bytes(16),<br>init_time<br>)<br>local_zero = cipher_for_mask.encrypt(<br>bytes(16)<br>)<br>local_ct1 = cipher_for_mask.encrypt(<br>ct1_local<br>)<br>mask_cipher2 = xor(<br>server_ct3,<br>xor(local_ct1, local_zero)<br>)<br>print("\[+\] CT1 lokal:", ct1_local.hex())<br>print("\[+\] CT3 server:", server_ct3.hex())<br>print("\[+\] MASK cipher2:", mask_cipher2.hex())<br>return mask_cipher2<br>\# ============================================================<br>\# RECOVER CT1<br>\# ============================================================<br>def recover_ct1(ct2, ct3, mask_cipher2, init_time):<br>cipher = Cipher2(<br>bytes(16),<br>init_time<br>)<br>local_mask = cipher.encrypt(<br>bytes(16)<br>)<br>adjusted = xor(<br>xor(ct3, mask_cipher2),<br>local_mask<br>)<br>ct1 = cipher.decrypt(adjusted)<br>check = xor(<br>xor(cipher.encrypt(ct1), local_mask),<br>mask_cipher2<br>)<br>print("\[+\] CT1:", ct1.hex())<br>print("\[+\] CT2:", ct2.hex())<br>print("\[+\] CT3:", ct3.hex())<br>print("\[+\] Verification:", check == ct3)<br>assert check == ct3<br>return ct1<br>\# ============================================================<br>\# DES KEY / DECRYPT<br>\# ============================================================<br>def derive_des_key(init_time):<br>m = init_time // 13337<br>time_seed = (<br>m<br>\| (((m ^ (m \>\> 16)) & 0xFFFF) \<\< 16)<br>\| (((m ^ (m \>\> 32)) & 0xFFFFFFFF) \<\< 32)<br>)<br>time_seed \*= 0x13371337<br>time_seed &= (1 \<\< 64) - 1<br>return des_long_to_bytes(<br>time_seed,<br>blocksize=8<br>)<br>def des_decrypt_4x(data, init_time):<br>des = DES.new(<br>derive_des_key(init_time),<br>DES.MODE_ECB<br>)<br>state = data<br>for \_ in range(4):<br>state = des.decrypt(state)<br>return state<br>\# ============================================================<br>\# FINAL MASK RECOVERY<br>\# ============================================================<br>def bytes_to_matrix(data):<br>return \[<br>list(data\[i:i + 4\])<br>for i in range(0, 16, 4)<br>\]<br>def matrix_to_bytes(state):<br>return bytes(<br>state\[i\]\[j\]<br>for i in range(4)<br>for j in range(4)<br>)<br>def sb(state):<br>for i in range(4):<br>for j in range(4):<br>state\[i\]\[j\] = SBOX\[state\[i\]\[j\]\]<br>def sr(s):<br>s\[0\]\[3\], s\[1\]\[3\], s\[2\]\[3\], s\[3\]\[3\] = (<br>s\[3\]\[3\], s\[0\]\[3\], s\[1\]\[3\], s\[2\]\[3\]<br>)<br>s\[0\]\[2\], s\[1\]\[2\], s\[2\]\[2\], s\[3\]\[2\] = (<br>s\[2\]\[2\], s\[3\]\[2\], s\[0\]\[2\], s\[1\]\[2\]<br>)<br>s\[0\]\[1\], s\[1\]\[1\], s\[2\]\[1\], s\[3\]\[1\] = (<br>s\[1\]\[1\], s\[2\]\[1\], s\[3\]\[1\], s\[0\]\[1\]<br>)<br>def recover_mask(ct1, ct2, init_time):<br>if len(ct1) != 16 or len(ct2) != 16:<br>raise ValueError(<br>"ct1 dan ct2 harus 16 byte"<br>)<br>s_bytes = des_decrypt_4x(<br>ct2,<br>init_time<br>)<br>print("\[1\] Recovered State S:", s_bytes.hex())<br>state = bytes_to_matrix(s_bytes)<br>sb(state)<br>sr(state)<br>transformed = matrix_to_bytes(state)<br>print("\[2\] State setelah SB + SR:", transformed.hex())<br>mask = xor(ct1, transformed)<br>print("\[3\] Recovered MASK:", mask.hex())<br>assert xor(transformed, mask) == ct1<br>print("\[4\] XOR Verification: PASS")<br>return s_bytes, transformed, mask<br>\# ============================================================<br>\# PROCESS SAMPLE<br>\# ============================================================<br>def process_sample(sample_no, data):<br>if not data\["valid"\]:<br>print(<br>f"\n\[SAMPLE {sample_no}\] INVALID bucket pair. "<br>"Skip recovery."<br>)<br>return None<br>init_time = data\["init_time"\]<br>result = unscramble(data\["clue"\])<br>ct2 = result\[:16\]<br>ct3 = result\[16:\]<br>assert scramble(result) == data\["clue"\]<br>print(f"\n===== SAMPLE {sample_no}: UNSCRAMBLE =====")<br>print("\[+\] CT2:", ct2.hex())<br>print("\[+\] CT3:", ct3.hex())<br>print("\[+\] Unscramble verification: PASS")<br>print(f"\n===== SAMPLE {sample_no}: MASK CIPHER2 =====")<br>mask_cipher2 = recover_mask_cipher2(<br>data\["opt1"\],<br>init_time<br>)<br>print(f"\n===== SAMPLE {sample_no}: RECOVER CT1 =====")<br>ct1 = recover_ct1(<br>ct2,<br>ct3,<br>mask_cipher2,<br>init_time<br>)<br>print(f"\n===== SAMPLE {sample_no}: RECOVER FINAL MASK =====")<br>\_, \_, final_mask = recover_mask(<br>ct1,<br>ct2,<br>init_time<br>)<br>print(<br>f"\[+\] SAMPLE {sample_no} FINAL MASK: "<br>f"{final_mask.hex()}"<br>)<br>return final_mask<br>\# ============================================================<br>\# COMMON HELPERS USED BY CIPHER3 AND KEY EXPANSION<br>\# ============================================================<br>def rotl(x, n):<br>x &= 0xFFFFFFFF<br>return ((x \<\< n) \| (x \>\> (32 - n))) & 0xFFFFFFFF<br>def words_to_bytes(words):<br>return b"".join(<br>(w & 0xFFFFFFFF).to_bytes(4, "little")<br>for w in words<br>)<br>def xor_word(a, b):<br>if len(a) != len(b):<br>raise ValueError(f"Word XOR length mismatch: {len(a)} != {len(b)}")<br>return \[(x ^ y) & 0xFF for x, y in zip(a, b)\]<br>\# ============================================================<br>\# CIPHER3 CHACHA-LIKE INVERSE<br>\# ============================================================<br>def quarter_round(x, a, b, c, d):<br>x\[a\] = word(x\[a\] + x\[b\])<br>x\[d\] ^= x\[a\]<br>x\[d\] = rotl(x\[d\], 16)<br>x\[c\] = word(x\[c\] + x\[d\])<br>x\[b\] ^= x\[c\]<br>x\[b\] = rotl(x\[b\], 12)<br>x\[a\] = word(x\[a\] + x\[b\])<br>x\[d\] ^= x\[a\]<br>x\[d\] = rotl(x\[d\], 8)<br>x\[c\] = word(x\[c\] + x\[d\])<br>x\[b\] ^= x\[c\]<br>x\[b\] = rotl(x\[b\], 7)<br>def rotr(x, n):<br>return ((x \>\> n) \| (x \<\< (32 - n))) & 0xFFFFFFFF<br>def word(x):<br>return x & 0xFFFFFFFF<br>def inverse_quarter_round(x, a, b, c, d):<br>x\[b\] = rotr(x\[b\], 7)<br>x\[b\] ^= x\[c\]<br>x\[c\] = word(x\[c\] - x\[d\])<br>x\[d\] = rotr(x\[d\], 8)<br>x\[d\] ^= x\[a\]<br>x\[a\] = word(x\[a\] - x\[b\])<br>x\[b\] = rotr(x\[b\], 12)<br>x\[b\] ^= x\[c\]<br>x\[c\] = word(x\[c\] - x\[d\])<br>x\[d\] = rotr(x\[d\], 16)<br>x\[d\] ^= x\[a\]<br>x\[a\] = word(x\[a\] - x\[b\])<br>def second_phase(x):<br>quarter_round(x, 0, 4, 8, 12)<br>quarter_round(x, 1, 5, 9, 13)<br>quarter_round(x, 2, 6, 10, 14)<br>quarter_round(x, 3, 7, 11, 15)<br>quarter_round(x, 0, 5, 10, 15)<br>quarter_round(x, 1, 6, 11, 12)<br>quarter_round(x, 2, 7, 8, 13)<br>quarter_round(x, 3, 4, 9, 14)<br>def inverse_second_phase(x):<br>inverse_quarter_round(x, 3, 4, 9, 14)<br>inverse_quarter_round(x, 2, 7, 8, 13)<br>inverse_quarter_round(x, 1, 6, 11, 12)<br>inverse_quarter_round(x, 0, 5, 10, 15)<br>inverse_quarter_round(x, 3, 7, 11, 15)<br>inverse_quarter_round(x, 2, 6, 10, 14)<br>inverse_quarter_round(x, 1, 5, 9, 13)<br>inverse_quarter_round(x, 0, 4, 8, 12)<br>def forward_stream(state):<br>x = state.copy()<br>for \_ in range(10):<br>second_phase(x)<br>return words_to_bytes(x)<br>def bytes_to_words(data):<br>return \[<br>int.from_bytes(data\[i:i + 4\], "little")<br>for i in range(0, len(data), 4)<br>\]<br>def inverse_stream(stream):<br>x = bytes_to_words(stream)<br>for \_ in range(10):<br>inverse_second_phase(x)<br>return x<br>\# ============================================================<br>\# BRUTE FORCE 24 MASK PERMUTATIONS -\> KB<br>\# ============================================================<br>def recover_kb(masks):<br>print("\n" + "=" \* 70)<br>print("\[\*\] Brute-forcing 24 permutations of final masks")<br>print("=" \* 70)<br>candidates = \[\]<br>for perm in permutations(range(4)):<br>stream = b"".join(<br>masks\[i\]<br>for i in perm<br>)<br>state = inverse_stream(stream)<br>if state\[:4\] != CONSTANTS:<br>continue<br>if state\[12\] != COUNTER:<br>continue<br>kb = words_to_bytes(state\[4:12\])<br>iv = words_to_bytes(state\[13:16\])<br>if iv != md5(kb).digest()\[:12\]:<br>continue<br>if forward_stream(state) != stream:<br>continue<br>candidates.append(<br>(perm, stream, state, kb, iv)<br>)<br>if len(candidates) != 1:<br>print("\[!\] Valid candidates:", len(candidates))<br>for perm, stream, state, kb, iv in candidates:<br>print("\[+\] Perm:", perm)<br>print("\[+\] KB:", kb.hex())<br>print("\[+\] IV:", iv.hex())<br>raise RuntimeError(<br>"Expected exactly one valid permutation"<br>)<br>perm, stream, state, kb, iv = candidates\[0\]<br>print("\[+\] VALID PERMUTATION:", perm)<br>print("\[+\] STREAM:", stream.hex())<br>print("\[+\] CONSTANTS: PASS")<br>print("\[+\] COUNTER:", state\[12\])<br>print("\[+\] IV:", iv.hex())<br>print("\[+\] MD5 VALIDATION: PASS")<br>print("\[+\] FORWARD VALIDATION: PASS")<br>print("\[+\] RECOVERED KB:", kb.hex())<br>return kb<br>\# ============================================================<br>\# CIPHER1 KEY EXPANSION INVERSE<br>\# ============================================================<br>def transform(prev, round_no):<br>return \[<br>SBOX\[prev\[1\]\] ^ RCON\[round_no\]<br>\] + \[<br>SBOX\[prev\[(j + 1) % 4\]\]<br>for j in range(1, 4)<br>\]<br>def expand_key(masterkey):<br>words = \[<br>list(masterkey\[i:i + 4\])<br>for i in range(0, 16, 4)<br>\]<br>for i in range(4, 88):<br>if i % 4 == 0:<br>t = transform(words\[i - 1\], i // 4)<br>else:<br>t = words\[i - 1\]<br>words.append(xor_word(words\[i - 4\], t))<br>return words<br>def recover_masterkey(kb):<br>words = \[None\] \* 88<br>for i in range(8):<br>words\[80 + i\] = list(<br>kb\[i \* 4:(i + 1) \* 4\]<br>)<br>for i in range(87, 3, -1):<br>if i % 4 == 0:<br>t = transform(words\[i - 1\], i // 4)<br>else:<br>t = words\[i - 1\]<br>words\[i - 4\] = xor_word(<br>words\[i\],<br>t<br>)<br>masterkey = bytes(<br>b<br>for w in words\[:4\]<br>for b in w<br>)<br>expanded = expand_key(masterkey)<br>expanded_bytes = bytes(<br>b<br>for w in expanded<br>for b in w<br>)<br>if expanded_bytes\[-32:\] != kb:<br>raise RuntimeError(<br>"Recovered masterkey failed KB validation"<br>)<br>if expanded != words:<br>raise RuntimeError(<br>"Recovered masterkey failed full expansion validation"<br>)<br>print("\[+\] EXPANSION MATCH: True")<br>print("\[+\] KB MATCH: True")<br>print("\[+\] TOTAL WORDS:", len(expanded))<br>return masterkey<br>\# ============================================================<br>\# MAIN<br>\# ============================================================<br>def main():<br>masks = \[\]<br>used_buckets = set()<br>attempts = 0<br>print("\[\*\] Collecting 4 unique final masks")<br>print("\[\*\] Each OPT1 + OPT3 pair must share same 5-second bucket")<br>print("\[\*\] Buckets will not be reused")<br>print("\[\*\] Duplicate masks are discarded and retried")<br>while len(masks) \< SAMPLES:<br>attempts += 1<br>print(<br>f"\n\[\*\] Attempt {attempts}, "<br>f"accepted masks {len(masks)}/{SAMPLES}"<br>)<br>data = fetch_sample(<br>attempts,<br>used_buckets<br>)<br>if not data\["valid"\]:<br>print("\[!\] Different OPT1/OPT3 buckets. Discard.")<br>continue<br>mask = process_sample(<br>attempts,<br>data<br>)<br>if mask is None:<br>continue<br>if mask in masks:<br>print("\[!\] Duplicate final mask. Discard and retry.")<br>continue<br>masks.append(mask)<br>print(<br>f"\[+\] Accepted unique mask "<br>f"{len(masks)}/{SAMPLES}: {mask.hex()}"<br>)<br>print("\n" + "=" \* 70)<br>print("\[+\] FOUR UNIQUE FINAL MASKS")<br>print("=" \* 70)<br>for i, mask in enumerate(masks):<br>print(f"MASK {i}: {mask.hex()}")<br>\# Recover KB by trying all 24 mask orders<br>kb = recover_kb(masks)<br>\# Recover Cipher1 masterkey<br>print("\n\[\*\] Recovering Cipher1 masterkey from KB")<br>masterkey = recover_masterkey(kb)<br>print("\n" + "=" \* 70)<br>print("\[+\] FINAL MASTERKEY HEX:", masterkey.hex())<br>try:<br>print("\[+\] FINAL MASTERKEY ASCII:", masterkey.decode("ascii"))<br>except UnicodeDecodeError:<br>print("\[!\] Masterkey is not printable ASCII")<br>print("=" \* 70)<br>if \_\_name\_\_ == "\_\_main\_\_":<br>main() |

**Flag :**

**ARKAV{3fdd09330d13e236}**
