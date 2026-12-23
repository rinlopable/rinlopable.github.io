---
title: black-tulip
category: crypto
solved: 2026-10-25
written: 2026-10-26
challengeAuthor: dailycisea
date: 2026-12-23
uid: solve:qrsekuwjafcp
---

> Everyone who sits down here thinks they'll be the one to beat the house. The table closes after ten minutes.

## Penjelasan

Challenge provided us with black-tulip.zip & nc. I extracted the zip and got these files (exclude the solver.py)

![ls -R di folder challenge: utils, server.py, solver.py, utils/__init__.py, utils/listener.py](./assets/01.png)

There’s a server.py, which is basically the code running the game! Nice, we can actually read the dealer’s rules now. I started by looking for the part that handles our input and found this:

```py
def challenge(self, msg):
    opt = msg.get("option")
    if opt == "draw":
        return self._draw(msg)
    if opt == "guess":
        return self._guess(msg)
    return {"error": "option must be draw or guess"}
```

So there’s only 2 options: draw to get cards & guess to try winning. We send instructions in JSON, which is js a text format the server understand, ex:

```json
{"option": "draw", "count": 100}
```

That asks for 100 cards. They’re actually numbers, not physical card symbols, and the code says:

```py
MAX_DRAWS = 2500
```

So we can collect up to 2500 cards in 1 session, interesting, but why give us that many tho? Then i looked at guess

```py
def _guess(self, msg):
    self.exit = True
    secret = self.rng.getrandbits(128)
    if msg.get("secret") == secret:
        return {"flag": FLAG}
    return {"error": "the house wins", "secret": secret}
```

Aight now the goal is kinda clearer? We have to predict the next secret number & the server gives us the flag if our guess is correct! 1 thing i noticed was that the same self.rng kept showing up, this was kinda the part where i went back to deepseek and asks to explain what server.py actually means, in short, the server initializes a random number generator:

```py
self.rng = random.Random(int.from_bytes(os.urandom(32), "big"))
```

Then it deals cards with:

```py
def _deal(self):
    self.rng.random()
    return self.rng.getrandbits(64) >> 40
```

And the secret uses:

```py
secret = self.rng.getrandbits(128)
```

Wait but both \_deal() and \_guess() uses the exact same self.rng object. So i asked deepseek again,

![chat DeepSeek: nanya apakah angka kartu bisa dipakai buat nebak output berikutnya](./assets/02.png)

And yup, that was a promising direction. But deepseek told us that we aren’t really looking for a simple pattern in the card numbers? We need to learn about the random generator itself!

So python’s random.Random uses an algo called MT19937 & It’s a PRNG which means its numbers look random but it follows fixed rules. The seed here comes from os.urandom(32), so the starting randomness is strong. The problem is that MT19937 isn't designed to keep future outputs secret when an attacker can observe enough earlier outputs, so our first idea became: maybe the cards leak enough information to figure out the machine's state? But this line was kinda bothering me

```py
return self.rng.getrandbits(64) >> 40
```

So i asked deepseek again

![chat DeepSeek: cara nyusun ulang state MT19937 dari 24 bit tiap kartu](./assets/03.png)

And deepseek explained the missing trick: the way MT19937 updates its state and produces outputs can be written using linear equations over bits. I didn't come up with GF(2) out of nowhere, it came up in that explanation, and then I asked how it would work for our cards. We almost jumped straight into the code, but there was 1 detail deepseek pointed out

`self.rng.random()                         # hidden`

```py
return self.rng.getrandbits(64) >> 40     # visible part
```

MT19937 produces basic outputs in 32-bit chunks, often called words. In CPython, random() consumes two 32-bit words. getrandbits(64) consumes two more. So each card moves the generator forward by four words, but we only get the top 24 bits of the fourth word.

```text
One card:
  Word 1 → hidden (random())
  Word 2 → hidden (random())
  Word 3 → hidden (low half of getrandbits(64))
  Word 4 → its top 24 bits become the card
```

If we count words from zero, card number k shows:

```py
card[k] = MT_output[4*k + 3] >> 8
```

The >> 8 is because this time we're looking at the fourth 32-bit word by itself: keep 24 high bits, discard 8 low bits. At this point our plan was finally concrete. We knew what the server reveals, which hidden outputs to skip, and what we want to recover. After going back and forth on the idea, I asked DeepSeek to help turn it into solver.py. I also pointed out the 10-minute session limit, because a solver that takes forever would be pretty useless here lol. DeepSeek provided the Python implementation

![chat DeepSeek: minta dibikinin solver, dengan batas sesi 10 menit](./assets/04.png)

And after some trials and errors, we got the flag! SCH26{1ts_4_sh4m3_t0_d13_wh3n_1m_n0t_3v3n_20_y0}

## Solver

```py title="solver.py"
#!/usr/bin/env python3
"""
Black Tulip solver.

Model: tiap draw = 4 word MT19937 dikonsumsi.
  - random()        : word 1, 2  (hidden)
  - getrandbits(64) : word 3 (low), word 4 (high)
  - >> 40           : 24 bit teratas dari word 4
Idea: simbolik MT + Gaussian elimination GF(2) -> recover state -> maju ke guess.

Usage:
  python3 solve.py --offline 2000
  python3 solve.py <host> <port> 2000
"""
import json, os, socket, sys, time
import numpy as np

N, M = 624, 397
MATRIX_A = 0x9908b0df
UPPER_MASK, LOWER_MASK = 0x80000000, 0x7fffffff
TEMP_B, TEMP_C = 0x9d2c5680, 0xefc60000
N_BITS = N * 32           # 19968
N_WORDS = N_BITS // 64    # 312

# ---------------- Symbolic MT ----------------
class SymMT:
    def __init__(self):
        self.mt = [[1 << (j*32 + b) for b in range(32)] for j in range(N)]
        self.idx = 0
    def _twist(self):
        mt = self.mt
        for i in range(N):
            ip1, iM = (i+1) % N, (i+M) % N
            y0 = mt[ip1][0]
            new = [0]*32
            for k in range(30):
                new[k] = mt[iM][k] ^ mt[ip1][k+1]
            new[30] = mt[iM][30] ^ mt[i][31]
            new[31] = mt[iM][31]
            for k in range(32):
                if (MATRIX_A >> k) & 1:
                    new[k] ^= y0
            mt[i] = new
        self.idx = 0
    def genrand(self):
        if self.idx >= N:
            self._twist()
        y = list(self.mt[self.idx]); self.idx += 1
        o = y; y = list(o)
        for k in range(21): y[k] ^= o[k+11]
        o = y; y = list(o)
        for k in range(7, 32):
            if (TEMP_B >> k) & 1: y[k] ^= o[k-7]
        o = y; y = list(o)
        for k in range(15, 32):
            if (TEMP_C >> k) & 1: y[k] ^= o[k-15]
        o = y; y = list(o)
        for k in range(14): y[k] ^= o[k+18]
        return y

# ---------------- Numeric MT (verify/predict) ----------------
def _adv(mt, idx):
    if idx >= N:
        for i in range(N):
            y = (mt[i] & UPPER_MASK) | (mt[(i+1) % N] & LOWER_MASK)
            mt[i] = mt[(i+M) % N] ^ (y >> 1) ^ (MATRIX_A if (y & 1) else 0)
        idx = 0
    y = mt[idx]; idx += 1
    y ^= (y >> 11)
    y ^= (y << 7) & TEMP_B & 0xffffffff
    y ^= (y << 15) & TEMP_C & 0xffffffff
    y ^= (y >> 18)
    return mt, idx, y & 0xffffffff

def verify_state(state, cards, num_draws):
    mt = [(state >> (j*32)) & 0xffffffff for j in range(N)]
    idx = 0
    for k in range(num_draws):
        mt, idx, _ = _adv(mt, idx); mt, idx, _ = _adv(mt, idx)
        mt, idx, _ = _adv(mt, idx); mt, idx, high = _adv(mt, idx)
        if ((high >> 8) & 0xffffff) != cards[k]:
            print(f"[!] verify fail @card {k}", file=sys.stderr); return False
    print(f"[*] Verified all {num_draws} cards.", file=sys.stderr); return True

def predict_secret(state, num_draws):
    mt = [(state >> (j*32)) & 0xffffffff for j in range(N)]
    idx = 0
    for _ in range(4 * num_draws): mt, idx, _ = _adv(mt, idx)
    secret = 0
    for i in range(4):
        mt, idx, w = _adv(mt, idx); secret |= w << (32 * i)
    return secret

# ---------------- Build & solve ----------------
def build_matrix(cards, num_draws):
    n_eq = num_draws * 24
    Mx = np.zeros((n_eq, N_WORDS), dtype=np.uint64)
    bv = np.zeros(n_eq, dtype=np.uint8)
    sym = SymMT(); row = 0; t0 = time.time()
    for k in range(num_draws):
        sym.genrand(); sym.genrand(); sym.genrand()
        high = sym.genrand()
        c = cards[k]
        for i in range(24):
            big = high[i+8]
            Mx[row] = np.frombuffer(big.to_bytes(N_WORDS*8, 'little'), dtype=np.uint64)
            bv[row] = (c >> i) & 1
            row += 1
        if (k+1) % 200 == 0:
            print(f"  built {k+1}/{num_draws} ({time.time()-t0:.1f}s)", file=sys.stderr)
    return Mx, bv

def gauss(Mx, bv):
    n_rows = Mx.shape[0]; pivots = {}; nxt = 0; t0 = time.time()
    for col in range(N_BITS):
        if nxt >= n_rows: break
        wi, bi = col // 64, col % 64
        bits = ((Mx[nxt:, wi] >> np.uint64(bi)) & np.uint64(1)).astype(bool)
        if not bits.any(): continue
        pr = nxt + int(np.argmax(bits))
        if pr != nxt:
            Mx[[nxt, pr]] = Mx[[pr, nxt]]
            bv[nxt], bv[pr] = bv[pr], bv[nxt]
        bits = ((Mx[nxt+1:, wi] >> np.uint64(bi)) & np.uint64(1)).astype(bool)
        r2x = np.where(bits)[0] + nxt + 1
        if len(r2x):
            Mx[r2x] = Mx[r2x] ^ Mx[nxt]
            bv[r2x] = bv[r2x] ^ bv[nxt]
        pivots[col] = nxt; nxt += 1
        if nxt % 2000 == 0:
            print(f"  {nxt} pivots ({time.time()-t0:.1f}s)", file=sys.stderr)
    return pivots, nxt

def back_sub(Mx, bv, pivots):
    x = 0
    for col in sorted(pivots.keys(), reverse=True):
        row = pivots[col]
        coeff = int.from_bytes(Mx[row].tobytes(), 'little')
        rest = coeff & ~(1 << col)
        val = int(bv[row]) ^ ((rest & x).bit_count() & 1)
        if val: x |= (1 << col)
    return x

def solve(cards, num_draws):
    print("[*] Building symbolic system...", file=sys.stderr)
    Mx, bv = build_matrix(cards, num_draws)
    print(f"[*] Matrix {Mx.shape} {Mx.nbytes//1024//1024}MB", file=sys.stderr)
    print("[*] Gaussian elimination...", file=sys.stderr)
    pivots, rank = gauss(Mx, bv)
    print(f"[*] Rank {rank}/{N_BITS}", file=sys.stderr)
    state = back_sub(Mx, bv, pivots)
    verify_state(state, cards, num_draws)
    return predict_secret(state, num_draws)

# ---------------- Network ----------------
def recv_until(sock, marker, timeout=60):
    sock.settimeout(timeout); buf = b''
    while marker not in buf:
        try: chunk = sock.recv(65536)
        except socket.timeout: break
        if not chunk: break
        buf += chunk
    return buf

def run_network(host, port, num_draws):
    print(f"[*] Connecting {host}:{port}...", file=sys.stderr)
    sock = socket.create_connection((host, port), timeout=30)
    print("[*] Banner:", recv_until(sock, b'Options:', 10).decode(errors='replace')[:200], file=sys.stderr)
    sock.sendall((json.dumps({"option": "draw", "count": num_draws}) + "\n").encode())
    data = recv_until(sock, b'}', 30).decode(errors='replace')
    resp = json.loads(data[data.find('{'):data.rfind('}')+1])
    cards = resp['cards']
    print(f"[*] Got {len(cards)} cards", file=sys.stderr)
    secret = solve(cards, num_draws)
    print(f"[*] Guess = {secret}", file=sys.stderr)
    sock.sendall((json.dumps({"option": "guess", "secret": secret}) + "\n").encode())
    out = recv_until(sock, b'\n', 10).decode(errors='replace')
    print("[*] Response:", out, file=sys.stderr)
    print(out)
    sock.close()

def run_offline(num_draws):
    import random
    rng = random.Random(int.from_bytes(os.urandom(32), 'big'))
    cards = []
    for _ in range(num_draws):
        rng.random()
        cards.append(rng.getrandbits(64) >> 40)
    true_secret = rng.getrandbits(128)
    print(f"[*] Offline: true_secret={true_secret}", file=sys.stderr)
    pred = solve(cards, num_draws)
    print(f"[*] Predicted={pred}", file=sys.stderr)
    print(f"[{'MATCH' if pred == true_secret else 'MISMATCH'}]", file=sys.stderr)

def main():
    if len(sys.argv) < 2:
        print("Usage: solve.py --offline [N] | solve.py <host> <port> [N]", file=sys.stderr); sys.exit(1)
    if sys.argv[1] == '--offline':
        run_offline(int(sys.argv[2]) if len(sys.argv) > 2 else 1200)
    else:
        run_network(sys.argv[1], int(sys.argv[2]), int(sys.argv[3]) if len(sys.argv) > 3 else 1200)

if __name__ == '__main__':
    main()
```

Flag : SCH26{1ts_4_sh4m3_t0_d13_wh3n_1m_n0t_3v3n_20_y0}
