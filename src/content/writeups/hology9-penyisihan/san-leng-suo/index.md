---
title: 三棱锁
category: crypto
solved: 2026-09-19
written: 2026-09-20
date: 2026-12-23
---

| **Deskripsi :**<br>Handmade RSA is cool!<br>**Author :** Jersyy |
|---|

**Penjelasan :**

Aight seperti biasa setelah di extract we got both output and the chall file

![](./assets/picture-01.png)

I checked the output file first and got these values with weird names

![](./assets/picture-02.png)

after translating the hex, we got:

noodles = 4096

luggage = 384

teapot = n

button = e = 65537

fortune = ciphertext

Inside the course code,

![](./assets/picture-03.png)

The RSA primes were called jade (p) and paper (q). So the RSA modulus was:

Teapot = jade \* paper

OR

N = p \* q

Meaning the RSA values were:

- N = teapot
- E = button
- C = fortune

A bit theory about rsa is that rsa encryption uses 2 secret primes (p & q) then it multiplies them n = p\*q. The value n is public but the p & q must remain secret. To decrypt RSA, we typically need to know p & q. If we can factor the n, rsa will be broken. So the main goal is factor teapot into jade & paper! This uses RSA-OAEP → secure padding. So weakness was probably not in the padding. It must be in the way the RSA primes were generated. OK moving on, we could see that the source code generated 2 primes, jade & paper.

- Paper was generated normally
- BUT jade was generated using custom func → weight, stir, market, cook

Suspicious lol. The handmade prime is usually the weak one, soo we focused on the jade!

![](./assets/picture-04.png)

Mathematically, this is : a^2 - ab + b^2 → NOT RANDOM BTW this is the norm form of an eisentein integer (based on gpt)

Which means: weigh(a,b) acts like a special “size” or “norm” of the pair (a,b)

![](./assets/picture-05.png)

Mathematically:

def stir(x, y):

a, b = x

c, d = y

return (

a\*c - b\*d,

a\*d + b\*c - b\*d,

)

This is also important, because the func behaves like multiplication for those special pairs.

weigh(stir(x, y)) = weigh(x) \* weigh(y) → important! If the code keeps multiplying pairs w stir, their weight values also multiply!

![](./assets/picture-06.png)

Cook is also important! Bc cook repeatedly multiplies these atoms together: crystal = stir(crystal, atom)

Since weigh multiples nicely under stir, this means weigh(crystal) is made only from small prime factors up to 4096 → this is called smoothness!

- A number is smooth if all of its prime factors are small.
- In this chall → weight(crystal) is 4096-smooth.

Now regarding how jade is generated:

- After building crystal, the code does: jade = weigh((crystal\[0\] - 1, crystal\[1\]))
  - Which means: jade = weigh(crystal - 1)
- Sooo jade is NOT a random RSA prime. It’s generated from a smooth hidden structure.

Which means:

Small atoms → crystal → weigh(crystal) is 4096-smooth → jade = weigh(crystal - 1) → teapot = jade \* paper

We DONT know crystal, so no brute force.

Tbh at first we test many things WKKWKW starting from pollard p-1till smooth s enumeration, but in the end, because of the eisentein norm & how it’s related with the elliptic curves w j = 0 (form y^2 = x^3 + B), we finally tried using ECM. i told gpt to generate me the script & we got the flag :)

solver.py

```
#!/usr/bin/env python3

import re
import sys
import math
import random
import hashlib


# ============================================================
# Parsing
# ============================================================

def parse_output(path="output.txt"):
    text = open(path, "r", encoding="utf-8").read()

    def get(name):
        m = re.search(
            rf"^\s*{re.escape(name)}\s*=\s*(0x[0-9a-fA-F]+|\d+)",
            text,
            re.MULTILINE,
        )

        if not m:
            raise RuntimeError(f"{name} not found in {path}")

        return int(m.group(1), 0)

    N = get("teapot")
    BOUND = get("noodles")
    e = get("button")
    c = get("fortune")

    return N, BOUND, e, c


# ============================================================
# Small primes
# ============================================================

def primes_upto(n):
    sieve = bytearray(b"\x01") * (n + 1)

    if n >= 0:
        sieve[0] = 0

    if n >= 1:
        sieve[1] = 0

    for p in range(2, math.isqrt(n) + 1):
        if sieve[p]:
            sieve[p * p : n + 1 : p] = b"\x00" * (
                ((n - p * p) // p) + 1
            )

    return [
        p for p in range(2, n + 1)
        if sieve[p]
    ]


def stage1_prime_powers(bound):
    """
    ECM Stage 1 uses

        k = product(p^a <= B)

    for every prime p <= B.
    """

    out = []

    for p in primes_upto(bound):
        q = p

        while q * p <= bound:
            q *= p

        out.append((p, q))

    return out


# ============================================================
# EC arithmetic
#
# Curve:
#
#       y^2 = x^3 + B  (mod N)
#
# We intentionally use affine coordinates because the
# denominator itself is exactly what we want to inspect.
#
# A non-invertible denominator gives:
#
#       gcd(denominator, N)
#
# which can reveal p or q.
# ============================================================

INF = None


class FactorFound(Exception):
    def __init__(self, factor):
        self.factor = factor
        super().__init__(factor)


def inv_checked(a, N):
    """
    Return a^{-1} mod N.

    If a is not invertible, extract a factor instead.
    """

    a %= N

    g = math.gcd(a, N)

    if 1 < g < N:
        raise FactorFound(g)

    if g == N:
        # Completely zero denominator.
        # Caller should treat this as a failed curve/path.
        raise ZeroDivisionError

    return pow(a, -1, N)


def ec_add(P, Q, B, N):
    """
    Affine addition on

        y² = x³ + B

    over Z/NZ.

    Returns:
        R
    or
        INF
    or raises FactorFound.
    """

    if P is INF:
        return Q

    if Q is INF:
        return P

    x1, y1 = P
    x2, y2 = Q

    # P + (-P) = O
    if x1 == x2 and (y1 + y2) % N == 0:
        return INF

    if x1 == x2 and y1 == y2:
        # lambda = 3*x^2 / (2*y)
        den = (2 * y1) % N
        num = (3 * x1 * x1) % N
    else:
        # lambda = (y2-y1)/(x2-x1)
        den = (x2 - x1) % N
        num = (y2 - y1) % N

    inv = inv_checked(den, N)

    lam = (num * inv) % N

    x3 = (lam * lam - x1 - x2) % N
    y3 = (lam * (x1 - x3) - y1) % N

    return x3, y3


def ec_mul(P, k, B, N):
    """
    Double-and-add scalar multiplication.

    Every affine EC operation exposes its denominator.
    """

    R = INF
    Q = P

    while k:

        if k & 1:
            R = ec_add(R, Q, B, N)

        k >>= 1

        if k:
            Q = ec_add(Q, Q, B, N)

    return R


# ============================================================
# j=0 curve generation
# ============================================================

def random_j0_curve(N, rng):
    """
    Choose random x,y and define

        B = y² - x³ mod N

    so that

        P=(x,y)

    is automatically on

        y² = x³+B.
    """

    x = rng.randrange(1, N)
    y = rng.randrange(1, N)

    B = (y * y - x * x * x) % N

    # If B itself exposes a factor, use it immediately.
    g = math.gcd(B, N)

    if 1 < g < N:
        raise FactorFound(g)

    # B == 0 gives singular y²=x³.
    if B == 0:
        return None

    return B, (x, y)


# ============================================================
# ECM Stage 1
# ============================================================

def ecm_stage1(
    N,
    bound,
    curves=100,
    seed=None,
    verbose=True,
):
    """
    Lenstra ECM Stage 1 restricted to j=0 curves.

    For each curve:

        P <- random point
        P <- [p^a]P

    for every prime p <= bound, with p^a <= bound.

    A failed inversion gives gcd(denominator,N).
    """

    rng = random.Random(seed)

    powers = stage1_prime_powers(bound)

    if verbose:
        print("[+] ECM Stage 1")
        print("[+] bound =", bound)
        print("[+] primes =", len(powers))
        print("[+] curves =", curves)
        print()

    for curve_no in range(1, curves + 1):

        if verbose:
            print(
                f"[*] curve {curve_no}/{curves}",
                end="",
                flush=True,
            )

        try:
            generated = random_j0_curve(N, rng)

            if generated is None:
                if verbose:
                    print("  -> singular")
                continue

            B, P = generated

            if verbose:
                print(
                    f"  B=0x{B:x}",
                    end="",
                    flush=True,
                )

            # Main Stage 1 loop.
            for prime, prime_power in powers:

                P = ec_mul(
                    P,
                    prime_power,
                    B,
                    N,
                )

            # If no denominator failed, this curve did not
            # find a smooth enough group order.
            if verbose:
                print("  -> no factor")

        except FactorFound as ex:

            g = ex.factor

            if 1 < g < N:
                print()
                print()
                print("=" * 72)
                print("[+] FACTOR FOUND")
                print("=" * 72)
                print("method :", "j=0 ECM Stage 1")
                print("curve  :", curve_no)
                print("factor :", g)
                print("other  :", N // g)
                print()

                return g

        except ZeroDivisionError:

            if verbose:
                print("  -> degenerate")

    return None


# ============================================================
# RSA
# ============================================================

def egcd(a, b):
    if b == 0:
        return a, 1, 0

    g, x1, y1 = egcd(b, a % b)

    return g, y1, x1 - (a // b) * y1


def modinv(a, m):
    g, x, _ = egcd(a, m)

    if g != 1:
        raise ValueError(
            f"modular inverse does not exist: gcd={g}"
        )

    return x % m


def rsa_private_key(N, p, q, e):
    """
    Compute d using lambda(N)=lcm(p-1,q-1).
    """

    lam = math.lcm(p - 1, q - 1)

    d = modinv(e, lam)

    return d


# ============================================================
# MGF1
# ============================================================

def mgf1(seed, length, hashfunc):
    out = bytearray()

    counter = 0

    while len(out) < length:

        c = counter.to_bytes(4, "big")

        out.extend(
            hashfunc(seed + c).digest()
        )

        counter += 1

    return bytes(out[:length])


# ============================================================
# RSA-OAEP
# ============================================================

def oaep_decode(em, hashfunc, label=b""):
    """
    RSAES-OAEP decoding.

    Implements RFC 8017-style OAEP decoding.

    We return the message if valid, otherwise None.
    """

    hlen = hashfunc().digest_size

    if len(em) < 2 * hlen + 2:
        return None

    # EM = 0x00 || maskedSeed || maskedDB
    if em[0] != 0:
        return None

    masked_seed = em[1 : 1 + hlen]
    masked_db = em[1 + hlen :]

    lhash = hashfunc(label).digest()

    seed_mask = mgf1(
        masked_db,
        hlen,
        hashfunc,
    )

    seed = bytes(
        a ^ b
        for a, b in zip(
            masked_seed,
            seed_mask,
        )
    )

    db_mask = mgf1(
        seed,
        len(masked_db),
        hashfunc,
    )

    DB = bytes(
        a ^ b
        for a, b in zip(
            masked_db,
            db_mask,
        )
    )

    # DB =
    #
    #   lHash || PS || 0x01 || M
    #
    if DB[:hlen] != lhash:
        return None

    rest = DB[hlen:]

    try:
        separator = rest.index(b"\x01")
    except ValueError:
        return None

    # PS must consist entirely of zero bytes.
    if any(rest[:separator]):
        return None

    return rest[separator + 1 :]


def rsa_oaep_decrypt(N, d, c):
    """
    Try common OAEP hashes.

    Standard OAEP constructions commonly use SHA-1 or SHA-2.
    """

    k = (N.bit_length() + 7) // 8

    if c >= N:
        raise ValueError("ciphertext >= modulus")

    m = pow(c, d, N)

    EM = m.to_bytes(k, "big")

    hashes = [
        ("SHA-1", hashlib.sha1),
        ("SHA-256", hashlib.sha256),
        ("SHA-384", hashlib.sha384),
        ("SHA-512", hashlib.sha512),
    ]

    for name, hf in hashes:

        msg = oaep_decode(
            EM,
            hf,
            b"",
        )

        if msg is not None:

            print("[+] OAEP hash =", name)

            return msg

    return None


# ============================================================
# Main
# ============================================================

def main():

    path = (
        sys.argv[1]
        if len(sys.argv) > 1
        else "output.txt"
    )

    print("=" * 72)
    print("j=0 ECM Stage 1 -> RSA-OAEP")
    print("=" * 72)
    print()

    # --------------------------------------------------------
    # Parse challenge output
    # --------------------------------------------------------

    N, bound, e, c = parse_output(path)

    print("[+] teapot  =", N)
    print("[+] N bits  =", N.bit_length())
    print("[+] noodles =", bound)
    print("[+] button  =", e)
    print("[+] fortune =", c)
    print()

    # --------------------------------------------------------
    # Basic sanity
    # --------------------------------------------------------

    if N % 2 == 0:
        p = 2
        print("[+] trivial factor 2")
    else:
        p = None

    if p is None:

        # Number of random curves.
        #
        # Stage 1 success depends on the smoothness of the
        # elliptic-curve group order modulo one factor.
        #
        # 100 is a reasonable initial run. Increase to 500,
        # 1000, etc. if necessary.
        p = ecm_stage1(
            N,
            bound,
            curves=100,
            seed=None,
            verbose=True,
        )

    if p is None:
        print()
        print("[-] ECM Stage 1 did not find a factor.")
        print()
        print(
            "Try increasing curves, e.g. 500 or 2000."
        )
        return 1

    # --------------------------------------------------------
    # Verify factor
    # --------------------------------------------------------

    if N % p != 0:
        print("[-] Internal error: factor does not divide N")
        return 1

    q = N // p

    if p > q:
        p, q = q, p

    print("[+] p =", p)
    print("[+] q =", q)
    print()

    # --------------------------------------------------------
    # RSA private exponent
    # --------------------------------------------------------

    print("[*] Computing RSA private exponent")

    try:
        d = rsa_private_key(
            N,
            p,
            q,
            e,
        )
    except ValueError as ex:
        print("[-] RSA key error:", ex)
        return 1

    print("[+] d =", d)
    print()

    # --------------------------------------------------------
    # OAEP
    # --------------------------------------------------------

    print("[*] RSA-OAEP decrypt")

    msg = rsa_oaep_decrypt(
        N,
        d,
        c,
    )

    if msg is None:

        print()
        print(
            "[-] OAEP decoding failed for "
            "SHA-1/SHA-256/SHA-384/SHA-512."
        )

        print(
            "    If the challenge specifies another hash, "
            "add it to rsa_oaep_decrypt()."
        )

        return 2

    print()
    print("=" * 72)
    print("[+] PLAINTEXT")
    print("=" * 72)

    try:
        print(msg.decode())
    except UnicodeDecodeError:
        print(msg)

    print()

    return 0


if __name__ == "__main__":
    raise SystemExit(main())
```


**Flag :**

**HOLOGY9{6a13f7376abb4f93cbf42fd8e2f1dd9c}**
