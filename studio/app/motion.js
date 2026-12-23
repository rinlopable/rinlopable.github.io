// The two bits of movement CSS cannot know about by itself: where the line under
// the tabs was, and whether this is another page or the same one drawn again.
const EASE = "cubic-bezier(.23, 1, .32, 1)"
const places = new Map()
let last

export const still = () => matchMedia("(prefers-reduced-motion: reduce)").matches || document.documentElement.dataset.motion === "reduce"

/** slides the line under the tabs from where it was to the tab you chose */
function slide(nav) {
  const current = nav.querySelector("[aria-current]")
  if (!current) return
  // inside its tab, so it stays right when the window changes. only the way there is measured
  const bar = document.createElement("i")
  bar.className = "indicator"
  bar.setAttribute("aria-hidden", "true")
  current.append(bar)
  nav.classList.add("slides")
  const name = nav.getAttribute("aria-label")
  const { left: x, top: y, width } = current.getBoundingClientRect()
  const from = places.get(name)
  if (from && from.y === y && from.x !== x && !still()) {
    bar.animate([{ transform: `translateX(${from.x - x}px) scaleX(${from.width / width})` }, { transform: "none" }], { duration: 190, easing: EASE })
  }
  places.set(name, { x, y, width })
}

/**
 * watches only what is put straight into the page area, so typing and long lists
 * cost nothing
 */
export function watchPages(main) {
  new MutationObserver((changes) => {
    for (const node of changes.flatMap((c) => [...c.addedNodes])) {
      if (!node.classList?.contains("page")) continue
      // a filter or a save draws the same address again: that does not move
      const here = location.hash
      if (here !== last) node.classList.add("enter")
      last = here
      for (const nav of node.querySelectorAll("nav.tabs")) slide(nav)
    }
  }).observe(main, { childList: true })
}
