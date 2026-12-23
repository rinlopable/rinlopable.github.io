---
title: Usseewa
category: rev
solved: 2026-09-19
written: 2026-09-20
date: 2026-12-23
---

| **Deskripsi :**<br>A simple flag checker. Good luck.<br>**Author :** Ariq Ardian |
|---|

**Penjelasan :**

We were given a file which contains 3 types of file

![](./assets/picture-01.png)

I used GDRE to see what’s inside the pck bc there’s a chance that the flag will be hiding in this pck file

![](./assets/picture-02.png)

After extracting the file, we got these files & as i looked through it, i noticed that there’s a [main.gd](http://main.gd) inside the scripts folder

![](./assets/picture-03.png)

Ok so this is the first hint (?) that we got. The program itself ngga langsung bandingin input sama string flag, tapi:

1.  Ubah input jd byte array
2.  Ngecek panjang input
3.  Jalan dari 1 node to the other
4.  Hitung key & slot
5.  Manggil mixer.mix(..)
6.  Bandingin hasil dengan target

So far that’s all we got, next ternyata ada juga file main.tscn di folder scenes

![](./assets/picture-04.png)

Dapet lagi info kalo flag lengthnya tuh 60 bytes & first node nya dia tuh “memory_e59e6ba0” trs riap memory\_\* note jg pnya data position, rotation, metadata/shard, ticket, target, next. These data dipake sama [main.gd](http://main.gd) buat ngitung key, slot & target byte.

![](./assets/picture-05.png)

We tried to find memorymixer in the recovered GDScript files. Tapii there’s no class name memorymixer in the .gd files. Which means memory mixer is probably a native class registered from the dll, so we opened the dll in ghidra & searched for the string memorymixer, and this confirmed that the memorymixer class is implemented inside the native dll. After checking the native func, ada func yg menarik, which was: FUN_28b9815b0

![](./assets/picture-06.png)

Func ini sbnrnya cocok sama mix() karna:

1.  input/outputnya byte-like
2.  Return value dimask with & 0xff
3.  Isinya operation mixing (xor, shift, add, miltiply)
4.  Func ini dipake dlm konteks binding

So lets treat this fun funct sebagai implementation dari MemoryMixer.mix

Oke going back to the [main.gd](http://main.gd), we know that the func call is:

mixer.mix(raw\[slot\], key, seen, prev)

So we mapped the parameters like this:

v = raw\[slot\]

key = key

seen = seen

prev = prev

Why is this important? Cz seen & prev are both int but they’re used differently.

Each node also checks this equation:

mix(raw\[slot\], key, seen, prev) == target

And for every node, we already know:

known = key, seen, prev, target, slot

unknown = raw\[slot\]

Soo basically we only need to bruteforce one byte at a time & then we follow the node chian using metadata/next, repeat this for all 60 nodes & we can reconstruct the flag by placing each recovered byte into flag\[slot\]!

solver.py

```
import re
from pathlib import Path
from math import degrees, floor, ceil

# ============================================================
# Godot-compatible round() (half away from zero)
# ============================================================

def godot_round(x):
    if x >= 0:
        return int(floor(x + 0.5))
    else:
        return int(ceil(x - 0.5))

# ============================================================
# Read scene
# ============================================================

text = Path(
    "~/HOLOGY/ussewa/extracted/scenes/main.tscn"
).expanduser().read_text(encoding="utf-8")

start = re.search(r'metadata/start = "([^"]+)"', text).group(1)
count = int(re.search(r'metadata/count = (\d+)', text).group(1))

node_pat = re.compile(
    r'\[node name="([^"]+)" type="Node2D" parent="World".*?\]\n'
    r'position = Vector2\(([-\d.]+), ([-\d.]+)\)\n'
    r'rotation = ([-\d.]+)\n'
    r'metadata/shard = (\d+)\n'
    r'metadata/ticket = (\d+)\n'
    r'metadata/target = (\d+)\n'
    r'metadata/next = "([^"]+)"',
    re.S,
)

nodes = {}

for m in node_pat.finditer(text):
    name = m.group(1)
    nodes[name] = {
        "x": godot_round(float(m.group(2))),
        "y": godot_round(float(m.group(3))),
        "deg": godot_round(degrees(float(m.group(4)))),
        "shard": int(m.group(5)),
        "ticket": int(m.group(6)),
        "target": int(m.group(7)),
        "next": m.group(8),
    }

# ============================================================
# Build traversal
# ============================================================

order = []
cur = start

while cur != "END":
    order.append(cur)
    cur = nodes[cur]["next"]

assert len(order) == count

# ============================================================
# MemoryMixer::mix
#
# Decompiled signature:
#   this, v, key, seen, prev
# ============================================================

def rol8(x, r):
    return ((x << r) | (x >> (8 - r))) & 0xFF

def mix(v, key, seen, prev):
    b = (v ^ (key & 0xFF)) & 0xFF

    rot = ((seen % 7) + 1) & 7
    x = rol8(b, rot)

    left = seen * 0x1D + 0x71 + key * 0x0D

    right = (((seen << 4) & 0xFF) + prev)
    right = right + 0x2D + seen + x

    return (left ^ right) & 0xFF

# ============================================================
# Sanity check
# ============================================================

print("First five rounds:")

for i, name in enumerate(order[:5]):
    n = nodes[name]
    key = (n["x"] ^ n["y"] ^ n["deg"] ^ n["shard"]) & 0xFF
    slot = n["ticket"] ^ n["shard"] ^ 90

    print(
        f"{i:02d}",
        name,
        f"deg={n['deg']}",
        f"key={key}",
        f"slot={slot}",
        f"target={n['target']}",
    )

print()

# Expected:
# 00 Memory_e59e6ba0 deg=-148 key=107 slot=9 target=55

# ============================================================
# Invert
# ============================================================

flag = [0] * count
prev = 66

for seen, name in enumerate(order):
    n = nodes[name]

    key = (n["x"] ^ n["y"] ^ n["deg"] ^ n["shard"]) & 0xFF
    slot = n["ticket"] ^ n["shard"] ^ 90
    target = n["target"]

    found = None

    for v in range(256):
        if mix(v, key, seen, prev) == target:
            found = v
            break

    if found is None:
        raise RuntimeError(f"No solution at round {seen}")

    flag[slot] = found
    prev = target

flag_bytes = bytes(flag)

print("Bytes :", flag_bytes)
print("Hex   :", flag_bytes.hex())

try:
    print("ASCII :", flag_bytes.decode("ascii"))
except UnicodeDecodeError:
    print("Latin1:", flag_bytes.decode("latin1"))
```


**Flag :**

**HOLOGY9{i_dont_have_idea_to_generate_flagg_so_this_the_flag}**
