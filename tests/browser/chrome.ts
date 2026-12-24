/*
  Just enough to drive the Edge or Chrome that is already on this computer, over
  its own debugging protocol. No package to install, nothing in CI, and a throwaway
  profile: your own browser and its logins are never touched.
*/
import { existsSync, mkdirSync, readFileSync } from "node:fs"
import { join } from "node:path"
import { beforeClearing } from "../../studio/services/temp"

const PLACES = [
  process.env.STUDIO_BROWSER,
  ...["C:/Program Files (x86)", "C:/Program Files"].flatMap((p) => [`${p}/Microsoft/Edge/Application/msedge.exe`, `${p}/Google/Chrome/Application/chrome.exe`]),
  "/usr/bin/google-chrome", "/usr/bin/chromium", "/usr/bin/chromium-browser", "/usr/bin/microsoft-edge",
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
]

/** `patience` is how long one command may go unanswered before the browser is taken for dead */
export async function openBrowser(profile: string, { patience = 60_000 } = {}) {
  const exe = PLACES.find((p) => p && existsSync(p))
  if (!exe) throw new Error("no Edge or Chrome found. set STUDIO_BROWSER to its full path")
  mkdirSync(profile, { recursive: true })
  const child = Bun.spawn([exe, "--headless=new", "--remote-debugging-port=0", `--user-data-dir=${profile}`, "--no-first-run", "--disable-background-networking", "--disable-component-update", "--disable-sync", "about:blank"], { stdout: "ignore", stderr: "ignore" })
  // its profile cannot be cleared while it runs
  let real: number | undefined
  let closed = false
  // on windows the browser starts itself again, so what was spawned here is not the one
  // that holds the files. it is asked for its own number, and its whole tree is ended
  const end = () => {
    if (real && process.platform === "win32") Bun.spawnSync(["taskkill", "/pid", String(real), "/t", "/f"], { stdout: "ignore", stderr: "ignore" })
    child.kill()
  }
  beforeClearing(() => (closed ? child.kill() : end()))
  const portFile = join(profile, "DevToolsActivePort")
  for (let n = 0; !existsSync(portFile) || readFileSync(portFile, "utf8").split("\n").length < 2; n++) {
    if (n > 300) throw new Error("the browser did not start")
    await Bun.sleep(50)
  }
  const [port, path] = readFileSync(portFile, "utf8").split("\n")
  const socket = new WebSocket(`ws://127.0.0.1:${port}${path}`)
  await new Promise((resolve, reject) => { socket.onopen = resolve; socket.onerror = reject })

  let last = 0
  const waiting = new Map<number, { resolve: (v: any) => void; reject: (e: Error) => void }>()
  const listeners = new Map<string, (method: string, params: any) => void>()
  socket.onmessage = ({ data }) => {
    const m = JSON.parse(String(data))
    if (m.id) {
      const w = waiting.get(m.id)
      waiting.delete(m.id)
      m.error ? w?.reject(new Error(m.error.message)) : w?.resolve(m.result)
    } else listeners.get(m.sessionId)?.(m.method, m.params)
  }
  // a browser that dies answers nothing more. without this the run would wait for ever
  const gone = () => {
    for (const w of waiting.values()) w.reject(new Error("the browser is gone"))
    waiting.clear()
  }
  socket.onclose = () => {
    closed = true
    gone()
  }
  // a browser can also hang with the line still open, as edge does after some crashes
  const giveUp = () => {
    end()
    closed = true
    socket.close()
    gone()
  }
  const send = (method: string, params = {}, sessionId?: string) =>
    new Promise<any>((resolve, reject) => {
      if (socket.readyState !== WebSocket.OPEN) return reject(new Error("the browser is gone"))
      const timer = setTimeout(giveUp, patience)
      waiting.set(++last, { resolve: (v) => { clearTimeout(timer); resolve(v) }, reject: (e) => { clearTimeout(timer); reject(e) } })
      socket.send(JSON.stringify({ id: last, method, params, sessionId }))
    })

  const { processInfo } = await send("SystemInfo.getProcessInfo").catch(() => ({ processInfo: [] }))
  real = processInfo.find((p: { type: string }) => p.type === "browser")?.id

  async function tab() {
    const { targetId } = await send("Target.createTarget", { url: "about:blank" })
    const { sessionId } = await send("Target.attachToTarget", { targetId, flatten: true })
    const problems: string[] = []
    listeners.set(sessionId, (method, p) => {
      if (method === "Runtime.exceptionThrown") problems.push(p.exceptionDetails.exception?.description ?? p.exceptionDetails.text)
      // a refused save is part of what is tried here; broken scripts and blocked files are not
      if (method === "Log.entryAdded" && p.entry.level === "error" && !/status of 4\d\d/.test(p.entry.text)) problems.push(p.entry.text)
      if (method === "Page.javascriptDialogOpening") send("Page.handleJavaScriptDialog", { accept: true }, sessionId)
    })
    for (const domain of ["Runtime", "Log", "Page", "DOM"]) await send(`${domain}.enable`, {}, sessionId)

    /** runs in the page; `$`, `$$` and `byText` are there */
    const run = async (code: string) => {
      const expression = `(async () => { const $ = (s) => document.querySelector(s), $$ = (s) => [...document.querySelectorAll(s)], byText = (s, t) => $$(s).find((e) => e.textContent.trim().includes(t)); return ${code} })()`
      const { result, exceptionDetails } = await send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true }, sessionId)
      if (exceptionDetails) throw new Error(`${exceptionDetails.exception?.description ?? exceptionDetails.text}\n  in: ${code}`)
      return result.value
    }
    const until = async (code: string, ms = 15_000) => {
      for (const end = Date.now() + ms; ; await Bun.sleep(40)) {
        // an element itself cannot travel back, only that it is there
        const value = await run(`!!(${code})`).catch(() => undefined)
        if (value) return value
        if (Date.now() > end) throw new Error(`this never became true: ${code}\n  the page says: ${(await run("document.body.innerText")).slice(0, 700)}`)
      }
    }
    return {
      problems, run, until,
      goto: (url: string) => send("Page.navigate", { url }, sessionId),
      // back only when the new page is there: what was true on the old one must not count
      reload: async () => {
        await run("window.__before = true")
        await send("Page.reload", {}, sessionId)
        await until(`!window.__before && document.readyState === "complete"`)
      },
      size: (width: number, height: number) => send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile: false }, sessionId),
      /** waits for the element, then presses it */
      async click(selector: string, text = "") {
        const find = `byText(${JSON.stringify(selector)}, ${JSON.stringify(text)})`
        await until(`(() => { const e = ${find}; return e && !e.disabled })()`)
        await run(`void ${find}.click()`)
      },
      /** types into a field the way a person does */
      async type(selector: string, value: string) {
        await until(`$(${JSON.stringify(selector)})`)
        await run(`(() => { const e = $(${JSON.stringify(selector)}); e.focus(); e.select?.() })()`)
        await send("Input.insertText", { text: value }, sessionId)
        await run(`void $(${JSON.stringify(selector)}).dispatchEvent(new Event("change", { bubbles: true }))`)
      },
      /** the real mouse, resting on the middle of an element */
      async hover(selector: string) {
        await until(`$(${JSON.stringify(selector)})`)
        await run(`void $(${JSON.stringify(selector)}).scrollIntoView({ block: "nearest" })`)
        const [x, y] = await run(`(({ x, y, width, height }) => [x + width / 2, y + height / 2])($(${JSON.stringify(selector)}).getBoundingClientRect())`)
        await send("Page.bringToFront", {}, sessionId)
        await send("Input.dispatchMouseEvent", { type: "mouseMoved", x, y }, sessionId)
      },
      /** the real mouse, from one place in an element to another. places are parts of its size */
      async drag(selector: string, from: [number, number], to: [number, number]) {
        await until(`$(${JSON.stringify(selector)})`)
        const r = await run(`(({ x, y, width, height }) => ({ x, y, width, height }))($(${JSON.stringify(selector)}).getBoundingClientRect())`)
        const mouse = (type: string, [x, y]: [number, number]) => send("Input.dispatchMouseEvent", { type, x: r.x + x * r.width, y: r.y + y * r.height, button: "left", buttons: type === "mouseReleased" ? 0 : 1, clickCount: 1 }, sessionId)
        await send("Page.bringToFront", {}, sessionId)
        await mouse("mousePressed", from)
        for (const part of [0.3, 0.7, 1]) await mouse("mouseMoved", [from[0] + (to[0] - from[0]) * part, from[1] + (to[1] - from[1]) * part])
        await mouse("mouseReleased", to)
      },
      /** the real wheel over an element, which also reaches into a frame */
      async wheel(selector: string, down: number) {
        await until(`$(${JSON.stringify(selector)})`)
        await run(`void $(${JSON.stringify(selector)}).scrollIntoView({ block: "center" })`)
        const [x, y] = await run(`(({ x, y, width, height }) => [x + width / 2, y + height / 2])($(${JSON.stringify(selector)}).getBoundingClientRect())`)
        await send("Page.bringToFront", {}, sessionId)
        await send("Input.dispatchMouseEvent", { type: "mouseWheel", x, y, deltaX: 0, deltaY: down }, sessionId)
      },
      /** as if the computer asked for it: a theme, or less motion */
      prefer: (features: Record<string, string>) => send("Emulation.setEmulatedMedia", { features: Object.entries(features).map(([name, value]) => ({ name, value })) }, sessionId),
      /** anything else the browser can be asked */
      ask: (method: string, params = {}) => send(method, params, sessionId),
      async upload(selector: string, ...files: string[]) {
        await until(`$(${JSON.stringify(selector)})`)
        const { root } = await send("DOM.getDocument", {}, sessionId)
        const { nodeId } = await send("DOM.querySelector", { nodeId: root.nodeId, selector }, sessionId)
        await send("DOM.setFileInputFiles", { nodeId, files }, sessionId)
      },
      async picture(path: string, whole = false) {
        // a tab behind another one draws nothing, and its picture would take minutes
        await send("Page.bringToFront", {}, sessionId)
        // things that fade in only move once the tab is in front
        await Bun.sleep(300)
        await Bun.write(path, Buffer.from((await send("Page.captureScreenshot", { format: "png", captureBeyondViewport: whole }, sessionId)).data, "base64"))
      },
    }
  }
  return { tab, close: async () => {
    await send("Browser.close").catch(() => {})
    closed = true
    await child.exited
  } }
}
export type Tab = Awaited<ReturnType<Awaited<ReturnType<typeof openBrowser>>["tab"]>>
