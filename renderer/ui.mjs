export function element(tag, className, text) {
  const node = document.createElement(tag);
  node.className = className;
  if (text !== undefined) {
    node.textContent = text;
  }
  return node;
}

// Small, self-contained line icons inherit the forum's foreground color.
const paths = {
  cube: "M12 2 3 7v10l9 5 9-5V7L12 2ZM3 7l9 5 9-5M12 12v10",
  materials: "M4 4h5v5H4zM15 4h5v5h-5zM4 15h5v5H4zM15 15h5v5h-5z",
  layers: "M12 3 2 8l10 5 10-5-10-5ZM2 12l10 5 10-5M2 16l10 5 10-5",
  single: "M12 6 2 11l10 5 10-5-10-5ZM3 16l9 4.5 9-4.5",
  up: "m6 15 6-6 6 6",
  down: "m6 9 6 6 6-6",
  next: "m9 6 6 6-6 6",
  previous: "m15 6-6 6 6 6",
  plus: "M5 12h14M12 5v14",
  minus: "M5 12h14",
  fit: "M4 9V5a1 1 0 0 1 1-1h4m6 0h4a1 1 0 0 1 1 1v4m0 6v4a1 1 0 0 1-1 1h-4m-6 0H5a1 1 0 0 1-1-1v-4M9 12a3 3 0 1 0 6 0 3 3 0 1 0-6 0",
  expand: "M4 10V4h6m4 0h6v6m0 4v6h-6m-4 0H4v-6",
  shrink: "M10 4v6H4m16 0h-6V4m0 16v-6h6M4 14h6v6",
  close: "M6 6l12 12M18 6 6 18",
  locate:
    "M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12Zm7 0a3 3 0 1 0 6 0 3 3 0 1 0-6 0",
  search: "M4 10a6.5 6.5 0 1 0 13 0 6.5 6.5 0 1 0-13 0Zm11 5 6 6",
  reset: "M4 10a8 8 0 1 1 1 7M4 4v6h6",
  grid: "M3 3h18v18H3zM9 3v18m6-18v18M3 9h18M3 15h18",
};

export function icon(name) {
  const ns = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(ns, "svg");
  svg.setAttribute("class", "litematic-icon");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("aria-hidden", "true");
  const path = document.createElementNS(ns, "path");
  path.setAttribute("d", paths[name]);
  svg.append(path);
  return svg;
}

export function button(className, label, symbol, showText = false) {
  const node = element("button", "litematic-tool " + className);
  node.type = "button";
  if (symbol) {
    node.append(icon(symbol));
  }
  if (showText || !symbol) {
    node.append(label);
  } else {
    node.title = label;
    node.setAttribute("aria-label", label);
  }
  return node;
}
