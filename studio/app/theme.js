// before the first paint: your saved theme, sidebar and motion, or the system's
const root = document.documentElement
root.dataset.theme = localStorage.getItem("studio-theme") ?? ""
root.dataset.motion = localStorage.getItem("studio-motion") ?? ""
if (localStorage.getItem("studio-sidebar") === "collapsed" || matchMedia("(max-width: 720px)").matches) {
  root.classList.add("collapsed")
}
// scripts ask the system about motion, the cat too. your choice here answers first
const system = matchMedia.bind(window)
window.matchMedia = (query) => system(root.dataset.motion === "reduce" && query === "(prefers-reduced-motion: reduce)" ? "all" : query)
