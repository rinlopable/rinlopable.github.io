---
title: Super Secure Server
category: web
solved: 2026-12-30
written: 2026-12-30
challengeAuthor: tiffany_ttn
difficulty: Beginner
tags: [flask, docker, devtools, information-disclosure, authentication]
archive: true
uid: practice:qggovqbpycpa
date: 2026-12-30
---

>I just finished developing my very first API to handle secure logins to my very own website! To keep things extra secure, I won't even tell you my username, so now there's really no way you can hack me!
>
>http://login.web.broncoctf.xyz
## the challenge

beginner web challenge from BroncoCTF 2026, made by tiffany_ttn

> To keep things extra secure, I won't even tell you my username, so now there's really no way you can hack me!

surely nothing could go wrong here LMAO

## running the website locally

the original challenge is archived, so i used the files from the [official repository](https://github.com/SCUBroncoSec/BroncoCTF-2026-Public) and ran the website in my Kali VM

```bash
cd web/superSecureServer/infra
sudo docker compose up --build
```

i initially forgot sudo and got a permission denied error from the Docker socket (again lol). after adding sudo, the Flask server started successfully

```bash
sudo docker ps
```

port mapping was `0.0.0.0:80->80/tcp`, so i opened `http://127.0.0.1` in Firefox

![the login page](./assets/login.webp)

## checking what the browser receives

i opened DevTools with F12, went to the Network tab and tried logging in with `test` as both the username and password

![failed login attempt](./assets/failed-login.webp)

as expected, incorrect username or password. but something caught my attention in the Network tab

![the config request in the network tab](./assets/network.webp)

there was a `GET /config` request returning status 200 with a JSON response. there was also no login POST request visible after my failed attempt, which made me wonder if the credentials were being checked on the client side instead

## inspecting /config

i clicked the config request and opened the Response tab

![the exposed credentials in the JSON response](./assets/config.webp)

anddd there it is, both the username and password were literally sitting inside the response

the username was `SuperSecretUser` and the password was exposed in plaintext too. no guessing, brute forcing or SQL injection needed

## why this works

![how the credentials leak from the server to the browser](./assets/flow.png)

when a browser sends a request to an API, the server can return data in JSON format. DevTools lets us inspect that response even if the website doesn't display it anywhere on the page

in this case, the server sent the actual credentials before i even logged in. hiding them from the UI doesn't make them secret because the browser already has access to the response

this is an example of **sensitive information disclosure**. the lack of a visible login request also suggests client-side credential checking, although i didn't inspect the backend code to confirm the exact implementation

normally the browser should send the entered credentials to the server, and the server should verify them against a securely stored password hash. it should never send the correct password back to the browser

## getting the flag

i used the exposed credentials to log in and got redirected to `/flag`

![flag recovered](./assets/flag.webp)

```text
bronco{d0nt_3xp0se_p@ssw0rd5!}
```

## another way

instead of opening DevTools, we can request the same endpoint from the terminal

```bash
curl http://127.0.0.1/config
```

this should return the same JSON response (alternative method, not separately tested during my solve)

## takeaway

sometimes the easiest way to solve a web challenge is just to look at what the browser is receiving. i didn't even need Burp Suite or a script for this one

the author said they wouldn't tell us the username, meanwhile the API casually gave us the username AND the password 😭
