// Consistent 24-unit line icons. Labels live on the surrounding control.
const paths = {
  target: "M12 4A8 8 0 1 0 12 20A8 8 0 1 0 12 4M12 2V6M12 18V22M2 12H6M18 12H22M12 10A2 2 0 1 0 12 14A2 2 0 1 0 12 10",
  folder: "M3 6Q3 4 5 4H10L13 7H19Q21 7 21 9V18Q21 20 19 20H5Q3 20 3 18Z",
  down: "M6 9L12 15L18 9",
  settings: "M10 3H14L15 5L17 6L20 6L22 10L20 12L22 14L20 18L17 18L15 19L14 21H10L9 19L7 18H4L2 14L4 12L2 10L4 6H7L9 5ZM15.5 12A3.5 3.5 0 1 1 8.5 12A3.5 3.5 0 1 1 15.5 12",
  refresh: "M20 11A8 8 0 1 0 19 16M20 5V11H14",
  check: "M4 12L10 18L20 6",
  spark: "M10 4Q11 12 19 13Q11 14 10 22Q9 14 1 13Q9 12 10 4ZM19 2V8M16 5H22",
  adjust: "M3 6H21M3 18H16M16 18H21M8 3V9M16 15V21M3 12H21",
  bookmark: "M5 21V5Q5 3 7 3H17Q19 3 19 5V21L12 16Z",
  copy: "M9 9H21V21H9ZM15 5V3H3V15H5",
  pen: "M4 16L17 3L21 7L8 20H4ZM14 6L18 10M13 20H21",
  list: "M3 5H4M8 5H21M3 12H4M8 12H21M3 19H4M8 19H21",
  external: "M14 3H21V10M21 3L11 13M10 5H4V20H19V14",
  more: "M5 11A1 1 0 1 0 5 13A1 1 0 1 0 5 11M12 11A1 1 0 1 0 12 13A1 1 0 1 0 12 11M19 11A1 1 0 1 0 19 13A1 1 0 1 0 19 11",
  star: "M12 2L15 9L22 10L17 15L18 22L12 18L6 22L7 15L2 10L9 9Z",
  plug: "M8 3V8M16 3V8M5 8H19V11Q19 17 12 17Q5 17 5 11ZM12 17V22",
  about: "M12 3A9 9 0 1 0 12 21A9 9 0 1 0 12 3ZM12 11V16M12 7V8",
};

export function drawIcon(node, name) {
  const ns = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(ns, "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("aria-hidden", "true");
  const path = document.createElementNS(ns, "path");
  path.setAttribute("d", paths[name]);
  svg.append(path);
  node.prepend(svg);
}

export function applyTheme(value) {
  document.documentElement.dataset.followSystem = String(!["dark", "light"].includes(value));
  document.documentElement.dataset.theme = value === "dark" || value === "light"
    ? value : systemTheme.matches ? "dark" : "light";
}

const systemTheme = matchMedia("(prefers-color-scheme: dark)");
systemTheme.addEventListener("change", () => {
  if (document.documentElement.dataset.followSystem === "true") applyTheme("system");
});
