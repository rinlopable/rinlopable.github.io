// before the first paint: your saved theme and sidebar, or the system's
const root = document.documentElement
root.dataset.theme = localStorage.getItem("studio-theme") ?? ""
if (localStorage.getItem("studio-sidebar") === "collapsed" || matchMedia("(max-width: 720px)").matches) {
  root.classList.add("collapsed")
}
