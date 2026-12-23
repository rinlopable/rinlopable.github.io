---
title: SistemAkademiX
category: crypto
solved: 2026-12-05
written: 2026-12-06
challengeAuthor: wequra
date: 2026-12-23
---

| **Deskripsi :**<br>Kurang-kurangin titip absen ges, better bolos aja dan biarin absen jadi merah, should've known better<br>nc chall.ctf.arkavidia.com 8270<br>**Author :** wequra |
|---|

**Penjelasan :**

Ok so for this chall, we got an academix attendance system and apparently our goal was to get the server to recognize us as present with an A grade. Sounds simple, except the server would always generate an attendance token with ALPA and E. LAAAAH trs gmn mau lulus kwkwkwkw

I started by looking at the token structure, one of the important parts was this func:

![](./assets/picture-01.png)

Basically the server combiens 3 strings: a header containing our session NIM, a tag that we can control, and a suffix containing the default attendance status, grade, and secret PIN. 1 thing that caught my attention as the AES.MODE_ECB. The issue was pretty clear from the validation requirement: the server wanted STATUS:HADIR and NILAI: A. while the token generator always produced STATUS:ALPHA and NILAI:E so we somehow needed to make the server decrypt a token containing the correct values without knowing the AES key.

![](./assets/picture-02.png)

In the discussion, gpt explained why the tag was interesting, since the plaintext is constructed as: HEADER \|\| TAG \|\| SUFFIX we can change the contents and length of the middle part. And bc ECB encrypts each 16byte block independently, we can potentially reuse ct blocks from diff tokens without needing the enc key! That pointed towards an ECB cut n paste attack. So instead of decrypting the token/guessing its key, kt coba buat atur posisi pt biar bbrp bagian yg dibutuhin tuh muncul sebagai block terpisah. Tp masalahnyaaaa kt gabisa asal potong ct. AES works with 16byte block, so the alignment has to be correct.

Headernya panjangny 20 bytes, artinya block pertama tuh udh keisi penuh and block kedua masih keisi 4 bytes dari header

- Block 0 : offset 0–15
- Block 1 : offset 16–31
- Block 2 : offset 32–47
- Block 3 : offset 48–63

Jd kl kt mau nempatin suatu string tepat di awal block 2, kt butuh 12 bytes tambahan after header, 20 + 12 = 32. This is why the filler length matters. Kl kt ngubah tag, kt bs geser bagian pt sampe dia ada tepat di batas block AES.

Before making the forged token, we need to generate separate ciphertext blocks containing STATUS:, HADIR, NILAI:, and A. Buat dapetin STATUS:, kt pake tag sepanjang 20 bytes biar suffix dimulai di offset 40. Meanwhile buat NILAI:, cukup 9 bytes biar block 2 berisi ATUS:ALPA\|NILAI:. For HADIR and A, kita pake 12 bytes filler di awal, trs sisanya diisi underscores biar masing-masing pas 16 bytes. Terakhir, tag sepanjang 11 bytes dipake buat ngehasilin satu full block PKCS#7 padding yang valid. And we ended up with these five tags:



```
tags = [
    b"X"*20,
    b"X"*12+b"HADIR"+b"_"*11,
    b"Y"*9,
    b"X"*12+b"A"+b"_"*15,
    b"Z"*11
]
```



Each tag has a different purpose.

- Tag pertama dipake buat pertahanin header sm bagian STATUS:
- Tag kedua ngehasilin block yg dimulai sama HADIR
- Tag ketiga ama keempat dipake buat bentuk NILAI:A
- Tag terakhir buat dapet valid PKCS#7 padding → penting karna sehabis ct blocks digabung, server ttp bakal ngelakuin unpadding b4 reading the token

Sehabis server ngencrypt kelima tag, ct nya kt split jd bbrp block ukuran 16 bytes, then we combine the blocks like this : t1\[:3\] + \[t2\[2\], t3\[2\], t4\[2\], t5\[-1\]

Jd kt ambil 3 block pertama dari token pertama, trs masing2 1 block dri 4 token lainnya. The idea is that the server will decrypt those blocks independently. Jd meskipun ct nya berasal dri bbrp token berbeda, pt hasil akhirnya ttp bs berisi nilai yg kt mau. Ada detail menarik jg di bagian parsingnya. Server make regex buat baa status & nilai, polanya \[A-Z\]+. Karna underscore bukan huruf kapital, chara \_ bs ngehentiin hasil match. So even tho the forged pt contains some extra filler, regexnya ttp bs baca status sebagai HADIR and nilai sebagai A.

After token berhasil menuhi kondisi status ama nilai, masih ada 1 hal yg perlu dilewati → PIN DOSEN!! Di source, pinnya terdiri dari 8 karakter hex. Awalnya mungkin keliatan kaya harus bruteforce, but then there’s another vuln. Server ternyata bandingin PIN dari krakter pertama sampe akhir & lgsg berhenti begitu nemuin chara yg salah. What’s interesting is that server jg ngasi feedback berupa jumlah karakter awal yg benerr!! Nah feedback x/8 ini bs digunain sebagai prefix oracle. Jd kt gaperlu nebak semua kemungkinan sekaligus, cukup cari 1 chara yg bener, trs lanjut ke posisi berikutnyaaa

After konsep exploitnya kelar, ak mnta gpt bantu adaptasi script crypto lamaku. Script lama itu sbnrnya dipake buat CBC timing oracle, sedangkan di chall ini kt perlu interaksi lgsg sama server to generate tokens and submit pin. And before finishing the solver, kt jg inspect format komunikasi server biar scriptnya bs ngikutin menu yg bner

![](./assets/picture-03.png)

So basically opt 1 is used to generate tokens, while opt 2 lets us submit a token and a pin guess. ak lanjut inspect opt 1, server minta input melalui nama kamu(hex) trs ngembaliin ct dengan prefix token absen:. Jd solver harus ngirim tag dlm bentuk hex and ngambil ct dri respons server.

![](./assets/picture-04.png)

Next ak coba opt 2 pake token biasa sm dummy pin and server ngembaliin:

DATA TIDAK VALID: status atau nilai salah,

masih bolos ya? :(

Ok make sense wkwkw. Token biasa soalnya emg masih punya alpa & e, jd server nolak token sblm ngecek pin. This confirmed the order we needed: first forge a token that passes the attendence validation, then use that token to query the pin orale!

![](./assets/picture-05.png)

Sehabis format menu tau, kt nyesuaiin solvernya spy bs generate 5 ct, ngelakuin block splicign, & coba pin satu2. And then finally, solvernya bisaaa

![](./assets/picture-06.png)

| solver.py |
|---|
| \#!/usr/bin/env python3<br>from pwn import \*<br>import re<br>HOST = "103.127.138.215"<br>PORT = 8270<br>context.log_level = "info"<br>HEX = "0123456789ABCDEF"<br>tags = \[<br>b"X" \* 20,<br>b"X" \* 12 + b"HADIR" + b"\_" \* 11,<br>b"Y" \* 9,<br>b"X" \* 12 + b"A" + b"\_" \* 15,<br>b"Z" \* 11,<br>\]<br>MENU = b"\> "<br>def read_response(io):<br>try:<br>return io.recvuntil(MENU, timeout=10)<br>except EOFError:<br>return b""<br>def create_token(io, tag, index):<br>log.info(f"Creating token {index}/5")<br>io.sendline(b"1")<br>io.sendlineafter(b"Nama kamu (hex): ", tag.hex().encode())<br>data = read_response(io)<br>m = re.search(rb"Token absen: (\[0-9a-fA-F\]+)", data)<br>if not m:<br>raise RuntimeError(f"Token {index} not found: {data!r}")<br>ct = bytes.fromhex(m.group(1).decode())<br>log.success(<br>f"Tag {index}: {len(ct)} bytes, "<br>f"{len(ct) // 16} blocks"<br>)<br>return ct<br>def split_blocks(ct):<br>if len(ct) % 16:<br>raise ValueError("Ciphertext length is not divisible by 16")<br>return \[<br>ct\[i:i + 16\]<br>for i in range(0, len(ct), 16)<br>\]<br>def forge(ciphertexts):<br>t1, t2, t3, t4, t5 = map(split_blocks, ciphertexts)<br>token_blocks = t1\[:3\] + \[<br>t2\[2\],<br>t3\[2\],<br>t4\[2\],<br>t5\[-1\],<br>\]<br>return b"".join(token_blocks)<br>def submit_guess(io, token, guess):<br>io.sendline(b"2")<br>io.sendlineafter(b"Token absen (hex): ", token.hex().encode())<br>io.sendlineafter(b"PIN dosen (hex): ", guess.encode())<br>try:<br>data = io.recvuntil(MENU, timeout=10)<br>except EOFError:<br>data = io.clean(timeout=1)<br>return data<br>def check_success(data):<br>if b"ARKAV{" in data or b"SELAMAT!" in data:<br>log.success("SUCCESS! Server returned the flag/message:")<br>print(data.decode(errors="replace"))<br>return True<br>return False<br>def main():<br>io = remote(HOST, PORT)<br>try:<br>\# Read initial banner and menu exactly once<br>banner = read_response(io)<br>print(banner.decode(errors="replace"))<br>\# Generate five ciphertexts<br>ciphertexts = \[\]<br>for i, tag in enumerate(tags, 1):<br>ct = create_token(io, tag, i)<br>ciphertexts.append(ct)<br>\# Forge token<br>token = forge(ciphertexts)<br>log.success(f"Forged token: {token.hex()}")<br>log.info(f"Token size: {len(token)} bytes")<br>\# Recover PIN using prefix feedback<br>pin = ""<br>for pos in range(8):<br>found = False<br>for char in HEX:<br>guess = pin + char<br>log.info(f"Testing position {pos + 1}: {guess}")<br>response = submit_guess(io, token, guess)<br>\# Success must be checked before x/8 parsing<br>if check_success(response):<br>return<br>match = re.search(rb"(\d+)/8", response)<br>if not match:<br>if not response:<br>log.warning("Connection closed by server")<br>else:<br>log.warning(f"Unexpected response: {response!r}")<br>return<br>score = int(match.group(1))<br>if score == pos + 1:<br>pin += char<br>log.success(<br>f"PIN progress: {pin} ({pos + 1}/8)"<br>)<br>found = True<br>break<br>if not found:<br>log.failure(f"Failed at position {pos + 1}")<br>return<br>log.success(f"Recovered PIN: {pin}")<br>except EOFError:<br>\# Server may close after returning success<br>remaining = io.clean(timeout=1)<br>if check_success(remaining):<br>return<br>log.warning(f"EOF. Remaining data: {remaining!r}")<br>finally:<br>io.close()<br>if \_\_name\_\_ == "\_\_main\_\_":<br>main() |

**Flag :** **ARKAV{{sud4h_integrit4s_s4mpe_minggu_4khir_sek4liny4_tipsen_ket4u4n_d0sen_l0h_y4h_wel4d4l4h}}**
