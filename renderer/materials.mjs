import { blockLabel } from "./block-labels.mjs";
import { button, element, icon } from "./ui.mjs";

const PAGE_SIZE = 50;
let nextId = 0;

// Reuse a small portion of the already decoded, Y-flipped atlas. No extra
// fetch, data URL or WebGL context is needed for material thumbnails.
function thumbnail(bitmap, sample) {
  if (!sample) {
    return icon("cube");
  }
  const [u, v, w, h, r, g, b] = sample;
  const node = element("canvas", "litematic-materials__tile");
  node.width = node.height = 24;
  node.setAttribute("aria-hidden", "true");
  const ctx = node.getContext("2d", { willReadFrequently: true });
  if (!ctx) {
    return icon("cube");
  }
  ctx.imageSmoothingEnabled = false;
  ctx.scale(1, -1);
  ctx.drawImage(
    bitmap,
    u * bitmap.width,
    v * bitmap.height,
    w * bitmap.width,
    h * bitmap.height,
    0,
    -24,
    24,
    24
  );
  if (r !== 1 || g !== 1 || b !== 1) {
    const image = ctx.getImageData(0, 0, 24, 24);
    const factors = [r, g, b].map((c) => c ** (1 / 2.2));
    for (let i = 0; i < image.data.length; i += 4) {
      for (let channel = 0; channel < 3; channel++) {
        image.data[i + channel] *= factors[channel];
      }
    }
    ctx.putImageData(image, 0, 0);
  }
  return node;
}

export function createMaterials(root, header, copy, listen, selectMaterial) {
  const id = nextId++;
  const toggle = button(
    "litematic-materials__toggle",
    copy.materials,
    "materials",
    true
  );
  toggle.disabled = true;
  toggle.id = "litematic-materials-toggle-" + id;
  const panel = element("section", "litematic-materials__panel");
  panel.id = "litematic-materials-panel-" + id;
  panel.setAttribute("aria-labelledby", toggle.id);
  panel.hidden = true;
  toggle.setAttribute("aria-controls", panel.id);
  toggle.setAttribute("aria-expanded", "false");

  const searchBox = element("label", "litematic-materials__search");
  const search = element("input", "litematic-materials__input");
  search.type = "search";
  search.placeholder = copy.search;
  search.setAttribute("aria-label", copy.search);
  search.autocomplete = "off";
  search.maxLength = 512;
  searchBox.append(icon("search"), search);
  const meta = element("div", "litematic-materials__meta");
  const scope = element(
    "span",
    "litematic-materials__scope",
    copy.materials_scope
  );
  const whole = button("", copy.materials_scope);
  const current = button("", copy.single_layer);
  const count = element("span", "litematic-materials__matches");
  count.setAttribute("aria-live", "polite");
  meta.append(scope, whole, current, count);
  const list = element("ol", "litematic-materials__list");
  list.tabIndex = 0;
  list.setAttribute("aria-label", copy.materials);
  const paging = element("div", "litematic-materials__pages");
  const previous = button("", copy.previous_page, "previous");
  const next = button("", copy.next_page, "next");
  const pageLabel = element("span", "");
  paging.append(previous, pageLabel, next);
  panel.append(searchBox, meta, list, paging);
  header.append(toggle, panel);

  let bitmap, entries, layerCounts, selected;
  let page = 0;
  let onlyLayer = false;
  function render() {
    if (panel.hidden || !entries) {
      return;
    }
    const filter = search.value.trim().toLowerCase().replaceAll(" ", "_");
    const matches = entries.filter(
      (entry) =>
        (!onlyLayer || layerCounts[entry.index]) &&
        (!filter || entry.key.includes(filter))
    );
    if (onlyLayer) {
      matches.sort((a, b) => layerCounts[b.index] - layerCounts[a.index]);
    }
    scope.hidden = Boolean(layerCounts);
    whole.hidden = current.hidden = !layerCounts;
    whole.setAttribute("aria-pressed", String(!onlyLayer));
    current.setAttribute("aria-pressed", String(onlyLayer));
    count.textContent =
      matches.length.toLocaleString() +
      " " +
      (matches.length === 1 ? copy.material_type : copy.types);
    const pages = Math.ceil(matches.length / PAGE_SIZE);
    page = Math.min(page, Math.max(0, pages - 1));
    paging.hidden = pages < 2;
    pageLabel.textContent = page + 1 + " / " + pages;
    previous.disabled = page === 0;
    next.disabled = page + 1 >= pages;
    const start = page * PAGE_SIZE;
    const rows = document.createDocumentFragment();
    for (const entry of matches.slice(start, start + PAGE_SIZE)) {
      const row = element("li", "");
      const action = element("button", "litematic-materials__item");
      action.type = "button";
      action.dataset.index = String(entry.index);
      action.title =
        (selected === entry ? copy.clear_filter : copy.isolate) +
        " · " +
        entry.name;
      action.setAttribute("aria-pressed", String(selected === entry));
      const name = element("span", "litematic-materials__name", entry.label);
      if (entry.id !== entry.label) {
        name.append(element("small", "", entry.id));
      }
      const amount = onlyLayer ? layerCounts[entry.index] : entry.count;
      action.setAttribute(
        "aria-label",
        (selected === entry ? copy.clear_filter : copy.isolate) +
          " " +
          entry.label +
          " · " +
          amount.toLocaleString()
      );
      action.append(
        thumbnail(bitmap, entry.sample),
        name,
        element(
          "span",
          "litematic-materials__quantity",
          amount.toLocaleString()
        ),
        icon("locate")
      );
      row.append(action);
      rows.append(row);
    }
    if (!matches.length) {
      rows.append(
        element(
          "li",
          "litematic-materials__empty",
          filter
            ? copy.no_matches
            : onlyLayer
              ? copy.empty_layer
              : copy.materials_empty
        )
      );
    }
    list.replaceChildren(rows);
    list.scrollTop = 0;
  }

  function setOpen(open) {
    panel.hidden = !open;
    toggle.setAttribute("aria-expanded", String(open));
    if (open) {
      render();
    } else {
      list.replaceChildren();
    }
  }

  listen(list, "click", (event) => {
    const item = event.target.closest(".litematic-materials__item");
    if (!item) {
      return;
    }
    const entry = entries[Number(item.dataset.index)];
    setOpen(false);
    toggle.focus({ preventScroll: true });
    selectMaterial(entry === selected ? undefined : entry);
  });
  listen(toggle, "click", () => setOpen(panel.hidden));
  listen(root, "keydown", (event) => {
    if (event.key === "Escape" && !panel.hidden) {
      event.preventDefault();
      event.stopPropagation();
      setOpen(false);
      toggle.focus();
    }
  });
  listen(root, "pointerdown", (event) => {
    if (
      !panel.hidden &&
      !panel.contains(event.target) &&
      !toggle.contains(event.target)
    ) {
      setOpen(false);
    }
  });
  listen(search, "input", () => {
    page = 0;
    render();
  });
  function selectScope(local) {
    onlyLayer = local;
    page = 0;
    render();
  }
  function flip(step) {
    page += step;
    render();
    list.focus({ preventScroll: true });
  }
  listen(whole, "click", () => selectScope(false));
  listen(current, "click", () => selectScope(true));
  listen(previous, "click", () => flip(-1));
  listen(next, "click", () => flip(1));
  return {
    init(data, texture) {
      bitmap = texture;
      entries = data.materials.map((entry, index) => {
        const { label, id: blockId } = blockLabel(
          entry.name,
          document.documentElement.lang
        );
        return {
          ...entry,
          index,
          label,
          id: blockId,
          sample: data.samples?.[index],
          key: (entry.name + " " + label).toLowerCase(),
        };
      });
      toggle.replaceChildren(
        icon("materials"),
        copy.materials + " (" + entries.length.toLocaleString() + ")"
      );
      toggle.disabled = false;
    },
    setFilter(entry) {
      selected = entry;
      render();
    },
    setLayer(y, counts) {
      layerCounts = counts;
      if (!counts) {
        onlyLayer = false;
      }
      current.textContent = "Y = " + y;
      page = 0;
      render();
    },
  };
}
