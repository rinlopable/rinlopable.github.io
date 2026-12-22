// The drawings on the statistics page. No library: a radar in SVG, columns and
// bars in plain boxes, one tooltip for all of them, and a table under each.
import { el } from "./ui.js"
import { NARROW, nameAt, points as outline, spot as at, WIDE } from "../../src/lib/radar.ts"

const SVG = "http://www.w3.org/2000/svg"
const svg = (tag, props = {}, ...children) => {
  const node = document.createElementNS(SVG, tag)
  for (const [key, value] of Object.entries(props)) {
    if (key.startsWith("on")) node.addEventListener(key.slice(2), value)
    else if (value !== undefined && value !== false) node.setAttribute(key, value)
  }
  node.append(...children.flat().filter((c) => c !== undefined && c !== false && c !== null))
  return node
}

export const still = () => matchMedia("(prefers-reduced-motion: reduce)").matches || document.documentElement.dataset.motion === "reduce"
const EASE = "cubic-bezier(.23, 1, .32, 1)"

/*
  Details are written in a line that belongs to the chart, under it, so nothing
  is ever covered. Hover, keyboard focus and a touch all fill it.
*/

const HINT = "point at it, tap it or tab to it for the numbers"
export const readout = () => el("p", { class: "readout" }, HINT)
const slot = (node) => node.closest("[data-chart]")?.querySelector(":scope > .readout")
function show(node, lines) {
  const [first, ...rest] = lines.filter(Boolean)
  slot(node)?.replaceChildren(el("b", {}, first), ...rest.map((line) => el("span", {}, line)))
}
const clear = (node) => slot(node)?.replaceChildren(HINT)

/** what makes a mark speak */
export const speaks = (lines) => ({
  onpointerenter: (e) => show(e.currentTarget, lines),
  onpointerleave: (e) => e.pointerType === "mouse" && document.activeElement !== e.currentTarget && clear(e.currentTarget),
  onfocus: (e) => show(e.currentTarget, lines),
  onblur: (e) => clear(e.currentTarget),
})

export const percent = (n, of) => (of ? `${Math.round((n / of) * 100)}%` : "–")

const table = (caption, head, rows) =>
  el("details", { class: "as-table" }, el("summary", {}, "as a table"),
    el("div", { class: "scroll" }, el("table", {}, el("caption", {}, caption),
      el("thead", {}, el("tr", {}, head.map((h) => el("th", { scope: "col" }, h)))),
      el("tbody", {}, rows.map(([first, ...rest]) => el("tr", {}, el("th", { scope: "row" }, first), rest.map((cell) => el("td", {}, String(cell)))))))))

export const legend = (items) => el("ul", { class: "legend" }, items.map(([key, label]) => el("li", {}, el("i", { "data-series": key, "aria-hidden": "true" }), label)))

/* the radar */

export const narrow = matchMedia("(max-width: 500px)")
let G = WIDE

/** what was last drawn, so a change moves from there and never from nothing */
let drawn = null
export const forgetRadar = () => (drawn = null)

const spot = (i, share) => at(G, i, share)
const points = (shares) => outline(G, shares)

export function radar({ axes, before, mode, max, overall, picked, onPick }) {
  G = narrow.matches ? NARROW : WIDE
  const value = (axis) => (mode === "practice" ? axis.practice : mode === "competition" ? axis.competition : axis.practice + axis.competition)
  const values = axes.map(value)
  const total = values.reduce((a, b) => a + b, 0)
  const shares = values.map((v) => v / max)
  const old = before && axes.map((a) => value(before.find((b) => b.key === a.key)) / max)

  const shape = svg("polygon", { class: "shape", points: points(shares) })
  const marks = axes.map((axis, i) => {
    const [x, y] = spot(i, shares[i])
    const then = before ? value(before.find((b) => b.key === axis.key)) : undefined
    const lines = [
      axis.name,
      `${values[i]} solve${values[i] === 1 ? "" : "s"}`,
      `${percent(values[i], total)} of the five on the radar`,
      `${percent(values[i], overall)} of all ${overall} solves`,
      mode === "combined" && `${axis.practice} practice · ${axis.competition} competition`,
      then !== undefined && `before: ${then}`,
    ]
    return svg("g", {
      class: "vertex", tabindex: "0", role: "button", "aria-pressed": String(picked === axis.key), "aria-label": lines.filter(Boolean).join(", "), "data-axis": axis.key,
      onclick: () => onPick(axis.key),
      onkeydown: (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); onPick(axis.key) } },
      ...speaks(lines),
    },
      svg("circle", { class: "hit", cx: x.toFixed(1), cy: y.toFixed(1), r: 16 }),
      svg("circle", { class: "dot", cx: x.toFixed(1), cy: y.toFixed(1), r: 4.5 }))
  })

  const names = axes.map((axis, i) => {
    const words = axis.name.split(" ")
    const lines = [...words, String(values[i])]
    const place = nameAt(G, i, lines.length)
    return svg("text", { class: "axis-name", x: place.x.toFixed(1), y: place.y.toFixed(1), "text-anchor": place.anchor, "data-axis": axis.key, "aria-hidden": "true", onclick: () => onPick(axis.key) },
      lines.map((line, n) => svg("tspan", { x: place.x.toFixed(1), dy: n ? 15 : 0, class: n === words.length ? "n" : undefined }, line)))
  })

  const picture = svg("svg", { class: "radar", viewBox: `0 0 ${G.W} ${G.H}`, "data-series": mode, role: "group", "aria-label": `solves by category: ${axes.map((a, i) => `${a.name} ${values[i]}`).join(", ")}` },
    [0.25, 0.5, 0.75, 1].map((s) => svg("polygon", { class: s === 1 ? "grid rim" : "grid", points: points(axes.map(() => s)) })),
    axes.map((_, i) => svg("line", { class: "grid", x1: G.CX, y1: G.CY, x2: spot(i, 1)[0].toFixed(1), y2: spot(i, 1)[1].toFixed(1) })),
    [0.5, 1].map((s) => svg("text", { class: "ring", x: G.CX + 4, y: (G.CY - G.R * s + 11).toFixed(1) }, String(max * s))),
    shape,
    old && svg("polygon", { class: "was", points: points(old) }),
    names,
    marks)

  if (!still()) {
    if (!drawn) shape.animate([{ transform: "scale(.6)", opacity: 0 }, { transform: "none", opacity: 1 }], { duration: 320, easing: EASE })
    else if (drawn.some((s, i) => s !== shares[i])) {
      const from = drawn
      const started = performance.now()
      const step = (now) => {
        const t = Math.min(1, (now - started) / 240)
        const eased = 1 - (1 - t) ** 3
        shape.setAttribute("points", points(shares.map((to, i) => from[i] + (to - from[i]) * eased)))
        if (t < 1 && shape.isConnected) requestAnimationFrame(step)
      }
      shape.setAttribute("points", points(from))
      requestAnimationFrame(step)
      // a hidden tab runs no frames, and the right shape must be there all the same
      setTimeout(() => shape.setAttribute("points", points(shares)), 300)
    }
  }
  drawn = shares
  shape.style.transformOrigin = `${G.CX}px ${G.CY}px`

  return el("figure", { class: "radar-figure", "data-chart": "radar" }, picture, readout(),
    table("solves per category", ["category", "practice", "competition", "together", "of the five", "of all solves", ...(before ? ["before"] : [])],
      axes.map((a, i) => [a.name, a.practice, a.competition, a.practice + a.competition, percent(values[i], total), percent(values[i], overall), ...(before ? [value(before.find((b) => b.key === a.key))] : [])])))
}

/* columns over time, stacked by where it came from */

const SERIES = [["practice", "practice"], ["competition", "competitions"], ["writeup", "write-ups"]]

export function columns({ title, items, label, unit = "contribution", grow }) {
  const max = Math.max(1, ...items.map((b) => b.total))
  const used = SERIES.filter(([key]) => items.some((b) => b[key]))
  const many = (n) => `${n} ${unit}${n === 1 ? "" : "s"}`
  const step = Math.ceil(items.length / 6)
  const bars = items.map((b, i) => {
    const lines = [label(b.key, true), many(b.total), ...(used.length > 1 ? used.filter(([key]) => b[key]).map(([key, name]) => `${b[key]} ${name}`) : [])]
    const stack = el("span", { class: "stack-bar" }, used.filter(([key]) => b[key]).map(([key]) => {
      const part = el("i", { "data-series": key })
      part.style.height = `${(b[key] / max) * 100}%`
      return part
    }))
    if (grow && !still()) stack.animate([{ transform: "scaleY(0)" }, { transform: "none" }], { duration: 260, delay: Math.min(i * 8, 120), easing: EASE, fill: "backwards" })
    return el("li", {},
      el("button", { type: "button", class: "col", "aria-label": lines.join(", "), ...speaks(lines) }, stack),
      el("span", { class: "tick", "aria-hidden": "true" }, i % step === 0 ? label(b.key) : ""))
  })
  return el("figure", { class: "chart", "data-chart": "columns" },
    used.length > 1 && legend(used.map(([key, name]) => [key, name])),
    el("div", { class: "plot" }, el("span", { class: "max", "aria-hidden": "true" }, String(max)), el("ol", { class: "columns-chart", "aria-label": title }, bars)),
    readout(),
    table(title, ["when", ...used.map(([, name]) => name), "together"], items.map((b) => [label(b.key, true), ...used.map(([key]) => b[key]), b.total])))
}

/* the running total */

export function line({ title, items, label, grow }) {
  const max = Math.max(1, items.at(-1)?.total ?? 0)
  // each point sits in the middle of its own slot, where the pointer finds it
  const x = (i) => ((i + 0.5) / items.length) * 100
  const y = (v) => 40 - (v / max) * 38
  const path = items.map((p, i) => `${i ? "L" : "M"}${x(i).toFixed(2)} ${y(p.total).toFixed(2)}`).join(" ")
  const picture = svg("svg", { class: "line-chart", viewBox: "0 0 100 40", preserveAspectRatio: "none", "aria-hidden": "true" },
    svg("path", { class: "wash", d: `${path} L${x(items.length - 1)} 40 L${x(0)} 40 Z` }),
    svg("path", { class: "stroke", d: path, "vector-effect": "non-scaling-stroke" }))
  if (grow && !still()) picture.animate([{ clipPath: "inset(0 100% 0 0)" }, { clipPath: "inset(0 0 0 0)" }], { duration: 420, easing: EASE })
  const step = Math.ceil(items.length / 6)
  return el("figure", { class: "chart", "data-chart": "line" },
    el("div", { class: "plot" },
      el("span", { class: "max", "aria-hidden": "true" }, String(max)),
      el("div", { class: "line-box" }, picture,
        el("ol", { class: "line-hits", "aria-label": title }, items.map((p, i) => {
          const lines = [label(p.key, true), `${p.total} in total`, `${p.added} added`]
          const dot = el("i", { "aria-hidden": "true" })
          dot.style.bottom = `${((40 - y(p.total)) / 40) * 100}%`
          return el("li", {}, el("button", { type: "button", class: i === items.length - 1 ? "col last" : "col", "aria-label": lines.join(", "), ...speaks(lines) }, dot), el("span", { class: "tick", "aria-hidden": "true" }, i % step === 0 ? label(p.key) : ""))
        })))),
    readout(),
    table(title, ["when", "solved then", "in total"], items.map((p) => [label(p.key, true), p.added, p.total])))
}

/* horizontal bars, one per thing, split in practice and competitions */

export function bars({ title, items, picked, onPick }) {
  const max = Math.max(1, ...items.map((i) => i.n))
  // children are inside their parent, so only the parents add up to the whole
  const total = items.reduce((sum, i) => sum + i.n, 0)
  const row = (item, child) => {
    const parts = item.parts ?? [["practice", item.n]]
    const fill = el("span", { class: "fill" }, parts.filter(([, n]) => n).map(([key, n]) => {
      const part = el("i", { "data-series": key })
      part.style.flexGrow = String(n)
      return part
    }))
    fill.style.width = `${(item.n / max) * 100}%`
    const lines = [item.label, `${item.n} solve${item.n === 1 ? "" : "s"}`, `${percent(item.n, total)} of all here`, ...(item.parts ?? []).filter(([, n]) => n).map(([key, n]) => `${n} ${key}`)]
    const inside = [el("span", { class: "name" }, item.label), el("span", { class: "track", "aria-hidden": "true" }, fill), el("span", { class: "n" }, String(item.n), el("small", {}, percent(item.n, total)))]
    return onPick && !child
      ? el("button", { type: "button", "aria-pressed": String(picked === item.label), "aria-label": lines.join(", "), onclick: () => onPick(item.label), ...speaks(lines) }, inside)
      : el("div", { class: "row", tabindex: "0", "aria-label": lines.join(", "), ...speaks(lines) }, inside)
  }
  return el("div", { class: "bars", "data-chart": "bars" },
    el("ul", { class: "hbars", "aria-label": title }, items.map((item) =>
      el("li", {}, row(item), item.children?.length > 0 && el("ul", { class: "under", "aria-label": `inside ${item.label}` }, item.children.map((c) => el("li", {}, row(c, true))))))),
    readout())
}
