---
title: Kitten But Not Cat
category: rev
solved: 2026-09-19
written: 2026-09-20
date: 2026-12-23
---

| **Deskripsi :**<br>Perasaan loginnya udah bener tapi kok masih tetep eror ya, mending cari kucing deh.<br>**Author :** FAZer0 |
|---|

**Penjelasan :**

![](./assets/picture-01.png)

Ok so as we can see, after we extract the .[tar.gz](http://tar.gz) file, we were given another zip file, which means we’ll also have to unzip that too to eventually get into the “main” file which is the .apk file.

![](./assets/picture-02.png)

I wanna see what’s inside the .apk, so i extract it into a folder and boom we got the files. Next i asked gpt which file is the most “important” to check and it told me to check the .xml file

![](./assets/picture-03.png)

Tbh i dont think there’s anything important here? Except for the fact that there’s 3 activities which are the main activity, register activity, & logcat. So i decided to open the .apk file with jadx-gui to make it easier for me (plus there’s also more visualisation in the app rather than in the CLI itself) and i searched for those 3 activities to see what they can do.

![](./assets/picture-04.png)

I told gpt to analyze & explain the code to me and it gave me some infos that said it’s most likely not in the register activity.

![](./assets/picture-05.png)

So i looked around the 2 other, and there’s some weird values in the logcat file

![](./assets/picture-06.png)

I thought it was the flag at first, but obviously it was a decoy, so i skipped this one too & looked through the last one (mainactivity)

![](./assets/picture-07.png)

Gpt told me that the code itself did check the credentialas, but it never told the user if it’s right or not. Even if the credentials are right, it gave us an error 404 instead. Sooo i decided to check this cryptohelper thingy bc turns out it was the one who caused this error

![](./assets/picture-08.png)

Hmmmm kosong tuh wkkwkw, everything straight up went to those 2 libraries (vault sec & core)

![](./assets/picture-09.png)

Ada tuh di yg core, so untuk check credentials ada di vault core, meanwhile yg get secret key ada diii vault sec. We want to focus on the credentials first bc it might be the one that’s causing the error.

![](./assets/picture-10.png)

Opened it in ghidra & told gpt to explain it to me & it told me to check for each FUN function one by one

![](./assets/picture-11.png)

Basically i need to extract the value of these DATs and make a python script based on this logic

![](./assets/picture-12.png)

After some extractions & XORs, i got the password: k1tt3n5

![](./assets/picture-13.png)

Moving on to the next function, the logic is basically the same old XORing as how we got the password, username = adminaseli

![](./assets/picture-14.png)

Last function told us how to get the flag :

![](./assets/picture-15.png)

And boom, dapet dehh

solver.py

```
# pass

c0 = 0x1C ^ 0x77
print("c0 =", hex(c0), chr(c0))

c1 = 0x9C - c0
print("c1 =", hex(c1), chr(c1))

c2 = c1 + 0x43
print("c2 =", hex(c2), chr(c2))

c3 = c2
print("c3 =", hex(c3), chr(c3))

c4 = 0xA7 - c3
print("c4 =", hex(c4), chr(c4))

c5 = c4 ^ 0x5D
print("c5 =", hex(c5), chr(c5))

c6 = c5 - 0x39
print("c6 =", hex(c6), chr(c6))

password = ''.join(chr(x) for x in [c0, c1, c2, c3, c4, c5, c6])
print("password =", password)

# username 

u0 = 0x55 ^ 0x34
print("u0 =", hex(u0), chr(u0))

u1 = u0 ^ 0x05
print("u1 =", hex(u1), chr(u1))

u2 = u1 ^ 0x09
print("u2 =", hex(u2), chr(u2))

u3 = u2 ^ 0x04
print("u3 =", hex(u3), chr(u3))

u4 = u3 ^ 0x07
print("u4 =", hex(u4), chr(u4))

u5 = u4 ^ 0x0f
print("u5 =", hex(u5), chr(u5))

u6 = u5 ^ 0x12
print("u6 =", hex(u6), chr(u6))

u7 = u6 ^ 0x16
print("u7 =", hex(u7), chr(u7))

u8 = u7 ^ 0x09
print("u8 =", hex(u8), chr(u8))

u9 = u8 ^ 0x05
print("u9 =", hex(u9), chr(u9))

username = ''.join(chr(x) for x in [u0, u1, u2, u3, u4, u5, u6, u7, u8, u9])
print("username =", username)

# flag 
DAT_00109020 = [0x23, 0x7f, 0x3a, 0x38, 0x70, 0x32, 0x0a, 0x17, 0x4b, 0x4e, 0x4a, 0x74, 0x3d, 0x5b, 0x55, 0x6c, 0x57, 0x3a, 0x6c, 0x4e, 0x4c, 0x4e, 0x75, 0x1a, 0x33, 0x47, 0x40, 0x60, 0x46, 0x5c, 0x3f, 0x07, 0x72, 0x1b, 0x26, 0x27, 0x5b, 0x0e, 0x60, 0x51, 0x7f, 0x5f, 0x04, 0x67,]

password_bytes = password.encode()

out = []

for i in range(44):
    decoded = DAT_00109020[i] ^ i ^ password_bytes[i % 7]
    out.append(decoded)

    print(
        "i =", i,
        "| DAT =", hex(DAT_00109020[i]),
        "| i =", hex(i),
        "| key =", chr(password_bytes[i % 7]),
        "| out =", hex(decoded),
        chr(decoded)
    )

flag = bytes(out).decode()
print("flag =", flag)
```


**Flag :**

**HOLOGY9{r34L_c0R3_M3m0Ry_m4N1pUlaT1oN_2E9CE}**
