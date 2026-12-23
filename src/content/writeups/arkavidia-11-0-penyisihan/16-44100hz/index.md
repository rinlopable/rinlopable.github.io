---
title: 16 44100Hz
category: misc
solved: 2026-12-05
written: 2026-12-06
challengeAuthor: adachi
date: 2026-12-23
---

| **Deskripsi :**<br>2 orang sudah sepakat sebelum lagu di-playy, sekilas.. terdengar seperti rekaman musik biasa.<br>**Author :** adachi |
|---|

**Penjelasan :**

Oke so we were given a file called stereo.wav. I figured we should start by checking/inspecting the audio first, so i told gpt to make me a script to inspect a wav file

![](./assets/picture-01.png)

After inspecting the file, turns out it’s a 17 second WAV with 2 channels, a sample rate fo 44100 Hz & 16 bit PCM samples

![](./assets/picture-02.png)

Pas liat waveformnya jujur ada 1 hal yg i noticed, both left and right channels looked almost identical to the point waveformnay tuh overlapping & susah dibedain. Bahkan ak awal2 tuh ngiranya itu cmn 1 channel wkwk so i was wondering whether the might be something hidden in the diff between the channels instead of the audio itself. Jd ak minta gpt buat bkin script yg bs compare channel kiri ama kanan

![](./assets/picture-03.png)

And surprisingly the diff signal was pretty large at the beginning tp almost flag after kurleb 5 seconds

![](./assets/picture-04.png)

Nahhh this was interesting, karna ada sinyal yg lowkey noticeable di awal, so ak pengen tau if there’s any pattern here, so i asked gpt to make a spectogram focusing on the first 5 sec

![](./assets/picture-05.png)

Whew the spectogram showed 2 freq bands switching back n forth. Awalnya ak gatau sih ini artinya apa, jd ak mnta gpt bantu track dominant freq in smaller intervals and we found 2 interesting frequencies: 1399.7 & 2196.4 Hz

![](./assets/picture-06.png)

Gpt explained that ts could be frequency shift keying (FSK) and basically FSK represents binary data using diff freq. So instead of directly storing 0 & 1, the signal switches between 2 tones. We tried maping them as :

- 1399.7 Hz → 0
- 2196.4 Hz → 1

Oke so now we had a possible way to recover the bits, tapi ASCII outputnya malah berantakkan cokkkkkk wkwkkww and apparently the first script used a 20 ms analysis window but moved it forward evert 5 ms. karna windownya overlapping, 1 actual symbol bs aja muncul berkali2. So instead of recovering the real message, kt tuh malah baca the same freq state berulang2 lollll, jd ak mnta gpt buat fix symbol recoverynya & ignore the silent intervals. Tp after trying it, the output still wasn’t readableeee huft. The duration estimation returned 10 ms and 20 ms as promising candidates. Disini tuh ak kepikiran, what if the 10 ms version was js reading each 20 ms symbol twice? Yaudahhh minta gpt buat compare both durations dehh

![](./assets/picture-07.png)

![](./assets/picture-08.png)

After running the comparison script, yaa keliatan lebii jelas sii. Yg 10 ms tuh produced 448 symbols, meanwhile yg 20ms decoding tuh produced 224 symbols. So 20ms made much more sense as the actual symbol duration!

![](./assets/picture-09.png)

Nah kan kt udh dpt tuh decoded bytes nyaa, tp janggal gasih kok aa sama dd nya appear twice? I suspected that it might be some kind of sync marker or packet delimiter? So i asked gpt sbnrnya itu tuh ada struktur tertentu apa ga sih di bytes after markernya tuhh and well at first gpt suggested a few possibilities, kaya packet types, headers, or checksums. But then i noticed that after the first DD AA, there were 9 bytes. With the 2nd had 15 bytes. DUA DUA NYA KAN BS DIBAGI SAMA TIGA WKWK yaudahh ak suggest grouping the data into 3 byte chunks to see whether the numbers made more sense

![](./assets/picture-10.png)

Trs interpreting the first few groups as integers gave:

![](./assets/picture-11.png)

Nahayoo kok malah cryptooo wkwkkwkwkwkw, 65537 jg familiar bgt karna itu biasanya dipake as an RSA public exponent and gpt jg ngiranya rsa, tp ak masih agak hmm emg iyah? 65537 is also prime and 3 could be a generator in mod arithmetic, jd ak penasaran whether 61578 & 53738 had a mathematical relationship with those 2 numbers,

![](./assets/picture-12.png)

That brought us to Diffie-Hellman!!

![](./assets/picture-13.png)

The private exponents a n b can be recovered by solving the discrete log. Normally, this should be difficult with large parameters, tp mod kt cmn 65537, so the search space harusnya small? Disini gpt gave us the script and it gave us :

- a = 57590
- b = 57476

![](./assets/picture-14.png)

Trs mslhnya gpt tu malah explore other mod relationships, yaa ak bingung dongg kan kt udh pnya both private exponents, jd knp kt g calculate the shared secret aja lgsg?

![](./assets/picture-15.png)

Yaudah dehh dapet shared secretnya 58659! Yaudahsi kl dh dpt shared secretnya harus ngapain ya…. KWWKWK well remember out original WAV was 17 seconds long, tp fsk signalnya cmn ada in the first 5 seconds. So basically we had only investigated 1 part of the file. Masih ada sekitar 12 detik audio yg blm kt explore!!! Yaudah i asked gpt to make a script that extract the LSBs from both PCM channels, focusing oon the audio after the 5th second, and something actually appeared

![](./assets/picture-16.png)

![](./assets/picture-17.png)

Wihh okee so there WERE hidden notes inside both channels! The text wasn’t readable when treated as 2 separate message and i suspected that the bytes needed to be combined alternately, jd dibuatin script deh

![](./assets/picture-18.png)

Eak turns out the hidden message was literally a protocol specification wkwkw, the note described how the earlier fsk bytes were structured!

![](./assets/picture-19.png)

Jd our 3 byte grouping actually made sense wkkwkw trs the same note also explained how to generate the keys:

![](./assets/picture-20.png)

Jd shared secret 58659 yg td kt dpt tuh ternyata dipake buat bikin 2 keys pake HKDF-SHA256, one key is used to find the hidden data, while the other is used to decrypt it ! next the note tells us where to look:

![](./assets/picture-21.png)

And Finally the note jelasin cara decrypt datanya:

![](./assets/picture-22.png)

Andd the solver is provided by gpt :)

| solver.py |
|---|
| \#!/usr/bin/env python3<br>"""<br>Extract and decrypt the STEREO HANDSHAKE / PROTOCOL 0.3 record.<br>Assumptions from the recovered protocol:<br>- Frame I = DD AA \|\| p(U24BE) \|\| g(U24BE) \|\| A(U24BE)<br>- Frame II = DD AA \|\| B(U24BE) \|\| nonce(12 bytes)<br>- DH p=65537, g=3, A=61578, B=53738<br>- Carrier is Left-channel PCM sample bit-plane 0 starting at sample 224596<br>- Index words are consecutive U32BE from SHAKE256(K_positions)<br>- Index = word mod N; repeated indices are discarded<br>- One continuous index sequence extracts U16BE length then record bytes<br>- Record = U16BE(length) \|\| ciphertext \|\| tag; length includes 16-byte tag<br>- ChaCha20-Poly1305, empty AAD<br>Requires:<br>pip install pycryptodome<br>Usage:<br>python solve_stereo_protocol.py input.wav<br>"""<br>import argparse<br>import hashlib<br>import hmac<br>import math<br>import struct<br>import wave<br>from pathlib import Path<br>from Crypto.Cipher import ChaCha20_Poly1305<br>FRAME1 = bytes.fromhex("DD AA 01 00 01 00 00 03 00 F0 8A")<br>FRAME2 = bytes.fromhex("DD AA 00 D1 EA 7B 5E BF 10 33 DE A3 CB D8 6E DA 66")<br>NONCE = bytes.fromhex("7B 5E BF 10 33 DE A3 CB D8 6E DA 66")<br>P = 65537<br>G = 3<br>A = 61578<br>B = 53738<br>CARRIER_START = 224596<br>TAG_SIZE = 16<br>def hkdf_sha256(ikm, salt, info, length=32):<br>"""RFC 5869 HKDF-SHA256."""<br>prk = hmac.new(salt, ikm, hashlib.sha256).digest()<br>t = b""<br>out = b""<br>counter = 1<br>while len(out) \< length:<br>t = hmac.new(prk, t + info + bytes(\[counter\]), hashlib.sha256).digest()<br>out += t<br>counter += 1<br>return out\[:length\]<br>def read_left_pcm(path):<br>with wave.open(str(path), "rb") as wf:<br>channels = wf.getnchannels()<br>width = wf.getsampwidth()<br>rate = wf.getframerate()<br>frames = wf.getnframes()<br>raw = wf.readframes(frames)<br>if channels \< 1:<br>raise ValueError("WAV has no channels")<br>if width == 1:<br>vals = \[b - 128 for b in raw\]<br>elif width == 2:<br>vals = struct.unpack("\<" + "h" \* (len(raw) // 2), raw)<br>elif width == 3:<br>vals = \[\]<br>for i in range(0, len(raw), 3):<br>chunk = raw\[i:i+3\]<br>if len(chunk) \< 3:<br>break<br>v = int.from_bytes(chunk, "little", signed=False)<br>if v & 0x800000:<br>v -= 1 \<\< 24<br>vals.append(v)<br>elif width == 4:<br>vals = struct.unpack("\<" + "i" \* (len(raw) // 4), raw)<br>else:<br>raise ValueError(f"Unsupported PCM width {width} bytes")<br>left = list(vals\[0::channels\])<br>return left, channels, width, rate, frames<br>def make_index_stream(key, carrier_len, needed_bits):<br>"""<br>Generate SHAKE256 words as U32BE, map modulo N, and discard duplicate<br>mapped indices. Return enough unique indices for needed_bits.<br>"""<br>if carrier_len \<= 0:<br>raise ValueError("Carrier is empty")<br>\# Plenty of SHAKE bytes for a max 65535-byte record plus duplicate drops.<br>raw = hashlib.shake_256(key).digest(16 \* 1024 \* 1024)<br>seen = set()<br>indices = \[\]<br>for off in range(0, len(raw) - 3, 4):<br>word = int.from_bytes(raw\[off:off+4\], "big")<br>idx = word % carrier_len<br>if idx in seen:<br>continue<br>seen.add(idx)<br>indices.append(idx)<br>if len(indices) \>= needed_bits:<br>return indices<br>raise RuntimeError(<br>f"SHAKE stream exhausted: got {len(indices)} unique indices, "<br>f"need {needed_bits}. Increase digest output size."<br>)<br>def extract_bits(carrier, indices, count):<br>return \[carrier\[indices\[i\]\] for i in range(count)\]<br>def bits_to_bytes(bits):<br>if len(bits) % 8:<br>raise ValueError("Bit count must be byte-aligned")<br>out = bytearray()<br>for i in range(0, len(bits), 8):<br>v = 0<br>for b in bits\[i:i+8\]: \# MSB first<br>v = (v \<\< 1) \| (b & 1)<br>out.append(v)<br>return bytes(out)<br>def main():<br>ap = argparse.ArgumentParser()<br>ap.add_argument("wav", help="Stereo PCM WAV carrier")<br>ap.add_argument("--start-index", type=int, default=CARRIER_START,<br>help="Left sample index where carrier begins")<br>ap.add_argument("--max-record", type=int, default=65535,<br>help="Safety cap on record length")<br>args = ap.parse_args()<br>left, channels, width, rate, frames = read_left_pcm(args.wav)<br>print("=== WAV ===")<br>print(f"Channels={channels}, sample_width={width\*8} bit, rate={rate} Hz")<br>print(f"Frames={frames}, duration={frames/rate:.6f} s")<br>print(f"Left samples={len(left)}")<br>if args.start_index \>= len(left):<br>raise ValueError("Carrier start index is beyond end of WAV")<br>\# Carrier is the LSB bit-plane of Left samples, from the specified index.<br>carrier_samples = left\[args.start_index:\]<br>carrier = \[sample & 1 for sample in carrier_samples\]<br>N = len(carrier)<br>print(f"Carrier starts at left sample {args.start_index}")<br>print(f"Carrier N={N} bits")<br>\# DH private exponents found by discrete log for this small group.<br>\# Verify both directions before using the shared integer.<br>a = 57590<br>b = 57476<br>shared1 = pow(B, a, P)<br>shared2 = pow(A, b, P)<br>if shared1 != shared2:<br>raise RuntimeError("DH shared-secret check failed")<br>shared = shared1<br>ikm = shared.to_bytes(3, "big") \# U24BE as protocol specifies<br>salt = hashlib.sha256(FRAME1).digest()<br>k_positions = hkdf_sha256(ikm, salt, b"positions", 32)<br>k_payload = hkdf_sha256(ikm, salt, b"payload", 32)<br>print("\n=== DH / HKDF ===")<br>print(f"DH shared integer={shared} (0x{shared:04X})")<br>print(f"IKM U24BE={ikm.hex()}")<br>print(f"Salt SHA256(Frame I)={salt.hex()}")<br>print(f"K_positions={k_positions.hex()}")<br>print(f"K_payload={k_payload.hex()}")<br>print(f"Frame II nonce={NONCE.hex()}")<br>\# First extract the 16-bit U16BE record length using the beginning<br>\# of the continuous index stream.<br>\# Generate maximum-size stream initially; all fields consume it continuously.<br>max_bits = 16 + args.max_record \* 8<br>indices = make_index_stream(k_positions, N, max_bits)<br>length_bits = extract_bits(carrier, indices, 16)<br>length_bytes = bits_to_bytes(length_bits)<br>record_len = int.from_bytes(length_bytes, "big")<br>print(f"\nExtracted U16BE length bytes={length_bytes.hex()} -\> {record_len}")<br>if record_len \< TAG_SIZE:<br>raise ValueError(f"Record length {record_len} is smaller than tag size {TAG_SIZE}")<br>if record_len \> args.max_record:<br>raise ValueError(<br>f"Record length {record_len} exceeds --max-record {args.max_record}"<br>)<br>\# Same index stream continues directly after the 16 length bits.<br>record_bits = extract_bits(carrier, indices, 16 + record_len \* 8)\[16:\]<br>record = bits_to_bytes(record_bits)<br>ciphertext = record\[:-TAG_SIZE\]<br>tag = record\[-TAG_SIZE:\]<br>Path("record.bin").write_bytes(record)<br>Path("ciphertext.bin").write_bytes(ciphertext)<br>Path("tag.bin").write_bytes(tag)<br>print(f"Record bytes={len(record)}")<br>print(f"Ciphertext bytes={len(ciphertext)}")<br>print(f"Tag={tag.hex()}")<br>print("Saved record.bin, ciphertext.bin, tag.bin")<br>cipher = ChaCha20_Poly1305.new(key=k_payload, nonce=NONCE)<br>cipher.update(b"") \# Empty AAD, explicitly per protocol<br>try:<br>plaintext = cipher.decrypt_and_verify(ciphertext, tag)<br>except ValueError as e:<br>print("\nAUTHENTICATION FAILED: tag mismatch.")<br>print("Possible causes: carrier indexing interpretation, Frame I bytes,")<br>print("index stream duplicate handling, or extracted record framing.")<br>raise SystemExit(1) from e<br>Path("plaintext.bin").write_bytes(plaintext)<br>print("\n=== SUCCESS ===")<br>print(f"Plaintext length={len(plaintext)}")<br>print("Saved plaintext.bin")<br>print("Hex:", plaintext\[:256\].hex(" "))<br>print("ASCII:", "".join(chr(x) if 32 \<= x \< 127 else "." for x in plaintext\[:512\]))<br>if \_\_name\_\_ == "\_\_main\_\_":<br>main() |

**Flag :** **ARKAV{m44f_y4h_jang4nn_sal4hinn_aku}**
