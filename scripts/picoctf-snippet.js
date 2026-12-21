/*
  Reads the daily numbers your own CyLab profile shows, without you typing them.
  Open learn.cylabacademy.org/profile, press F12, paste this into the Console.
  It only presses the "Previous" week arrow and reads the squares on screen,
  then downloads picoctf.json. Move that file to data/activity/private/exports/.
*/
;(async () => {
  const weeks = Number(prompt("how many weeks back?", "8"))
  const heading = [...document.querySelectorAll("main *")].find(
    (e) => !e.childElementCount && e.textContent.trim() === "Activity",
  )
  let box = heading
  while (box && !box.querySelector("[role=img]")) box = box.parentElement
  if (!box || !weeks) return alert("open your profile page first")
  ;[...box.querySelectorAll("button")].find((b) => b.textContent.trim() === "Week")?.click()

  const pause = (ms) => new Promise((done) => setTimeout(done, ms))
  const range = () => box.innerText.match(/^.*–.*20\d\d$/m)?.[0] ?? ""
  const months = "Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec".split(" ")
  const counts = {}
  for (let week = 0; week <= weeks; week++) {
    await pause(800)
    const years = range().match(/20\d\d/g)
    for (const square of box.querySelectorAll("[role=img][aria-label]")) {
      const found = square.ariaLabel.match(/, (\w{3}) (\d+) — (\d+) activit/)
      if (!found || !years || found[3] === "0") continue
      const month = months.indexOf(found[1]) + 1
      // a week across new year shows both years: december belongs to the first
      const year = month === 12 ? years[0] : years.at(-1)
      counts[`${year}-${String(month).padStart(2, "0")}-${found[2].padStart(2, "0")}`] = Number(found[3])
    }
    const previous = box.querySelector("button[aria-label=Previous]")
    if (week === weeks || !previous || previous.disabled) break
    const before = range()
    previous.click()
    for (let tries = 0; tries < 50 && range() === before; tries++) await pause(100)
  }
  const link = document.createElement("a")
  link.href = URL.createObjectURL(new Blob([JSON.stringify(counts, null, 2)], { type: "application/json" }))
  link.download = "picoctf.json"
  link.click()
  console.log(counts)
})()
