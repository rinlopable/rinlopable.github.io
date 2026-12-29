---
title: Unblur Me
category: web
solved: 2026-12-29
written: 2026-12-29
challengeAuthor: tiffany_ttn
difficulty: Beginner
tags: [client-side-bypass, css, devtools, blob-url]
description: 500 derivatives just to see an image? i went straight to the browser inspector instead
archive: true
uid: practice:soddwrccmhnu
date: 2026-12-29
---

>My friend tried to motivate me to review my derivatives by telling that me that I can unlock a top-secret image after I solve 500 challenges on this website. Unfortunately for her, I'm a firm believer in work smarter not harder, so I wonder if there's a way I can get the flag without actually doing any math?
>http://login.web.broncoctf.xyz
## the chall

this chall is literally a calculus quiz. solve 500 derivatives and we get to see whatever is hidden in the blurred image

since the ctf is already over, i downloaded the `Infra` folder from the [official repo](https://github.com/SCUBroncoSec/BroncoCTF-2026-Public/tree/main/Challenges/Web/Unblur%20Me/Infra) and hosted the chall locally in my kali vm

```bash
sudo docker compose up --build
```

once the container was running, i opened `http://127.0.0.1:81/`

![Docker running in Kali and the Calculus Review page with progress at 0/500](./assets/challenge.webp)

500 derivatives tho?? before we start doing math again, might as well check if the quiz is even needed to get to the image

## inspecting the image

i opened Firefox DevTools and inspected the blurred image. the interesting part was the `img` element inside `div.image-container`

![Firefox Inspector showing the image element and its blob URL while the quiz is at 0/500](./assets/inspector.webp)

this is the bit that caught my attention (shortened the blob URL bc that long random identifier isn't the important part)

```html
<img id="flag-image" src="blob:http://127.0.0.1:81/...">
```

`src` tells the browser where to get the image from, and in our case it's a blob URL. so even at `0/500`, there was already an image being loaded in the page

we can access the original image through its `src` while that blob URL is still active, instead of looking at the blurred version of it on the page (for example, by opening the URL from the Inspector)

![The original unblurred image opened in an image viewer, revealing the flag](./assets/flag.webp)

well that was a lot easier than 500 derivatives

## what even is a blob URL?

a `Blob` (Binary Large Object) is an object that holds data, such as the bytes of an image. a blob URL is basically a temporary address created by the browser so that things like an HTML `img` element can use that data

in this chall, the Docker log already gives us another clue:

```text
"GET /api/v1/internal/fetch-config-blob HTTP/1.1" 200 -
```

the request succeeded while the quiz was still at 0. for context, here's the relevant JavaScript, simplified from [Yogeshwar Peela's writeup](https://dev.to/exploitnotes/broncoctf-unblur-me-writeup-27a2) with the same endpoint and image id:

```js
fetch('/api/v1/internal/fetch-config-blob')
  .then(response => response.blob())
  .then(blob => {
    document.getElementById('flag-image').src = URL.createObjectURL(blob);
  });
```

- `fetch()` asks the server for the data
- `response.blob()` reads the response as a Blob
- `URL.createObjectURL(blob)` makes a temporary URL for that data
- assigning it to `src` lets the browser display the image

![Illustration of the response becoming a Blob, a blob URL and finally a blurred image on the page](./assets/blob-flow.png)

nothing wrong with blob URLs themselves btw. the funny part is that this one points to the actual secret when we haven't even solved one question yet

## why the blur doesn't protect anything

so where did the blur come from? it was just CSS:

```css
filter: blur(20px);
```

CSS controls how the browser displays something. the filter makes the image *look* blurred on the page, but it doesn't change the original image file that the browser received

so if we access the image separately from the page, there's no blur to undo. the browser already has the clear version

this is a client-side bypass. the real problem is that the server handed us the secret before checking if we'd finished the quiz

the client is the browser we're using, and the server is the application responding to our requests. we can inspect and change the HTML, CSS and JavaScript in our own browser, so the server needs to enforce any conditions that are supposed to protect a secret

![Comparison of the challenge's client-side blur and a safer server-side progress check](./assets/client-vs-server.png)

if the server only sent the original image after checking that all 500 answers were correct, there wouldn't be an original image for us to open at progress 0

## okay, but what if we only have the URL?

the Inspector was enough to get the flag, but this time let's pretend we're given just `http://127.0.0.1:81/` like in an actual ctf. no Docker logs telling us what to request and no source files to peek at

### first, what even is curl?

think of what happens when we open the chall in Firefox. the browser asks the server for the page, receives the HTML, then renders it and runs the JavaScript for us

`curl` lets us make a request from the terminal and see what the server sends back. it doesn't render the website like Firefox does, which is pretty useful here bc we're interested in the data itself

let's try the main page first:

```bash
curl http://127.0.0.1:81/
```

| part | what it means |
| --- | --- |
| `curl` | sends a request to the server (GET in this case) |
| `http://` | the protocol we're using |
| `127.0.0.1` | localhost, aka our own machine |
| `:81` | the port the chall is running on |
| `/` | the path to the main page |

what we'd see is the HTML itself, along with the JavaScript embedded in the page. no pretty calculus quiz in the terminal unfortunately

### but how do we know the endpoint in the first place?

there's no way i'd magically know a path like `/api/v1/internal/fetch-config-blob` just by looking at the website, so back to DevTools we go

open **Network** (`F12`), refresh the page, and look at the requests that show up. if there are too many, the Fetch/XHR filter can help narrow them down

here's what i found:

![Cropped screenshots from the Network tab: the quiz at zero, the selected GET request, and its path in the request headers](./assets/network-endpoint.png)

the request we care about is `fetch-config-blob`. check the Filename under Headers and look at the status on the left

```http
GET /api/v1/internal/fetch-config-blob HTTP/1.1
```

an endpoint is basically an address on the server where we can request some data or perform an action. in our case, the path is `/api/v1/internal/fetch-config-blob` and the host is `127.0.0.1:81`

look at the progress though, still `0/500` and we already got a `200` from that request lol. `200` tells us it succeeded, but we haven't checked the actual content yet

### finding it without DevTools

we could also do this entirely from the terminal. remember that `fetch()` function in the JavaScript earlier? since the HTML contains the script that loads the image, we can use `grep` to find it

```bash
curl -s http://127.0.0.1:81/ | grep -n 'fetch('
```

- `-s` hides curl's progress meter
- `|` passes curl's output to the next command
- `grep` searches through the text
- `-n` shows the matching line numbers
- `'fetch('` is the text we're trying to find

we'd get the same line from the JavaScript:

```js
fetch('/api/v1/internal/fetch-config-blob')
```

so even with just the URL, we can figure out where the image comes from. the blob URL we found earlier is created from the response to this request

### now we can actually download it

combine the server's URL with the path we just found:

```bash
curl http://127.0.0.1:81/api/v1/internal/fetch-config-blob -o output
```

the new part here is `-o` (lowercase o). it saves whatever the server sends back into a file, and i called it `output` for now

why didn't i just call it `flag.png`? bc at this point we don't actually know what kind of file it is yet

### wait, how do we know it's a PNG?

before guessing the extension, we can look at `Content-Type` in the response headers. this is what the server says it's sending back

![Cropped Response Headers in Firefox showing Content-Type: application/octet-stream](./assets/network-content-type.png)

here it says `application/octet-stream`, which basically means general binary data. so the server isn't even telling us it's a PNG here

we can also see these headers from the terminal:

```bash
curl -I http://127.0.0.1:81/api/v1/internal/fetch-config-blob
```

`-I` sends a HEAD request, asking for the headers without the response body (as long as the server supports it)

| Content-Type | what it tells us |
| --- | --- |
| `image/png` | PNG image |
| `image/jpeg` | JPEG image |
| `image/webp` | WebP image |
| `application/octet-stream` | some kind of binary data, could be anything |

this is where the same `file` command from Magic Ways comes in handy. instead of trusting the extension or the header, we can check the contents of the downloaded file

```bash
file output
```

for this chall it should be identified as PNG image data. if we want to double check, we can even look at the first 8 bytes ourselves:

```bash
xxd -l 8 output
```

remember the PNG signature? `89 50 4E 47 0D 0A 1A 0A`

once we know it's a PNG, *now* it makes sense to give it the right extension and open it

```bash
mv output flag.png
xdg-open flag.png
```

`mv` renames the file in this case, and `xdg-open` opens it in the default image viewer on Linux

and the image would be clear because we're getting its original bytes from the server, without the CSS that makes it blurry on the page

i got the flag with the Inspector, so the terminal commands above are an alternative to try rather than my actual solve. i do like this way of looking at it though, especially how we can go from a random request in Network to a file sitting in our own directory

## references

- [official challenge files](https://github.com/SCUBroncoSec/BroncoCTF-2026-Public/tree/main/Challenges/Web/Unblur%20Me)
- [MDN — blob URLs](https://developer.mozilla.org/en-US/docs/Web/URI/Reference/Schemes/blob)
- [Yogeshwar Peela — Unblur Me](https://dev.to/exploitnotes/broncoctf-unblur-me-writeup-27a2)
- [XESXOR — Unblur Me](https://www.xesxor.com/writeups/custom-other-unblur-me)
- [MoriartyPuth-Labs — BroncoCTF writeups](https://github.com/MoriartyPuth-Labs/BroncoCTF-Writeup)

## flag

as shown in the image:

```text
BRONCO{1_WOULDNT_M@K3_YOU_DO_C@LCULUS}
```
