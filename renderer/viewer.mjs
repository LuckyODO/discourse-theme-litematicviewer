import {
  AmbientLight,
  Box3,
  BufferAttribute,
  BufferGeometry,
  DirectionalLight,
  DoubleSide,
  LineBasicMaterial,
  LineSegments,
  Mesh,
  MeshLambertMaterial,
  NearestFilter,
  Scene,
  Sphere,
  SRGBColorSpace,
  Texture,
  Vector3,
  WebGLRenderer,
} from "three";
import {
  ATLAS_IMAGE_BASE64,
  ATLAS_SIZE,
  TEXTURE_VERSION,
} from "./generated/atlas-image.mjs";
import { createInspector } from "./inspector.mjs";
import { createMaterials } from "./materials.mjs";
import { createNavigation } from "./navigation.mjs";
import { createTransparentSorter } from "./transparent-sorter.mjs";
import { button, element, icon } from "./ui.mjs";

const DEFAULT_LABELS = {
  canvas_label: "Interactive 3D preview",
  reset: "Reset view",
  zoom_in: "Zoom in",
  zoom_out: "Zoom out",
  grid: "Grid",
  expand: "Full screen",
  shrink: "Exit full screen",
  perspective: "3D",
  front: "Front",
  side: "Side",
  top: "Top",
  view: "View",
  layer: "Layer",
  all_layers: "All layers",
  single_layer: "Single layer",
  layer_down: "Previous layer",
  layer_up: "Next layer",
  empty_layer: "No visible blocks on this layer.",
  layer_limit: "This layer is too complex. Showing the previous view.",
  materials: "Materials",
  materials_scope: "Entire schematic",
  materials_empty: "No blocks in this schematic.",
  search: "Search by name or block ID",
  no_matches: "No matching blocks.",
  isolate: "Show only",
  clear_filter: "Show all materials",
  material_type: "type",
  types: "types",
  previous_page: "Previous page",
  next_page: "Next page",
  clear_selection: "Clear selection",
  block: "block",
  blocks: "blocks",
  dimensions: "Dimensions",
  basic_models: "Vanilla block models and textures",
  fallback_model: "block uses a fallback model",
  fallback_models: "blocks use fallback models",
};

function makeGrid(box) {
  const size = box.getSize(new Vector3());
  const step =
    2 ** Math.max(0, Math.ceil(Math.log2(Math.max(size.x, size.z) / 64)));
  const x0 = Math.floor(box.min.x / step) * step - 2 * step;
  const z0 = Math.floor(box.min.z / step) * step - 2 * step;
  const x1 = Math.ceil(box.max.x / step) * step + 2 * step;
  const z1 = Math.ceil(box.max.z / step) * step + 2 * step;
  const vertices = [];
  for (let x = x0; x <= x1; x += step) {
    vertices.push(x, 0, z0, x, 0, z1);
  }
  for (let z = z0; z <= z1; z += step) {
    vertices.push(x0, 0, z, x1, 0, z);
  }
  const geometry = new BufferGeometry();
  geometry.setAttribute(
    "position",
    new BufferAttribute(new Float32Array(vertices), 3)
  );
  const grid = new LineSegments(
    geometry,
    new LineBasicMaterial({
      color: 0x708da1,
      transparent: true,
      opacity: 0.22,
      depthWrite: false,
    })
  );
  grid.userData.baseY = Math.floor(box.min.y);
  grid.position.y = grid.userData.baseY - 0.02;
  grid.renderOrder = 1;
  return grid;
}

/** No remote resources, persistent file cache, or continuous animation loop. */
export function create({
  container,
  buffer,
  workerUrl,
  theme,
  labels = {},
  onProgress,
  onReady,
  onError,
}) {
  const copy = { ...DEFAULT_LABELS, ...labels };
  const root = element("div", "litematic-viewer");
  root.dataset.theme = theme;
  const header = element("div", "litematic-viewer__header");
  const summary = element("div", "litematic-model-summary");
  const viewport = element("div", "litematic-canvas");
  const toolbar = element("div", "litematic-viewer__toolbar");
  const note = element(
    "small",
    "litematic-model-note",
    "Java " + TEXTURE_VERSION
  );
  note.title = copy.basic_models;
  const notice = element("div", "litematic-viewer__notice");
  notice.setAttribute("role", "status");
  notice.hidden = true;
  const views = element("div", "litematic-views");
  views.setAttribute("role", "group");
  views.setAttribute("aria-label", copy.view);
  const tools = element("div", "litematic-tools");
  const layer = element("input", "litematic-layer");
  layer.type = "range";
  layer.step = "1";
  layer.disabled = true;
  layer.setAttribute("aria-label", copy.layer);
  const layerValue = element(
    "output",
    "litematic-layer-value",
    copy.all_layers
  );
  const single = button("litematic-single", copy.single_layer, "single", true);
  const down = button("litematic-down", copy.layer_down, "down");
  const up = button("litematic-up", copy.layer_up, "up");
  const all = button("litematic-all", copy.all_layers, "reset");
  all.prepend(layerValue);
  const label = element("span", "litematic-layer-label", copy.layer);
  label.prepend(icon("layers"));
  header.append(summary, views);
  const filter = button("litematic-filter", copy.clear_filter, "close");
  filter.hidden = true;
  viewport.append(tools, note, notice, filter);
  toolbar.append(label, down, layer, up, all, single);
  root.append(header, viewport, toolbar);
  container.append(root);

  let renderer,
    navigation,
    inspector,
    worker,
    resizeObserver,
    mesh,
    grid,
    texture,
    bitmap,
    sorter;
  let origin, sphere, cells, initialMesh;
  let stopped = false;
  let ready = false;
  let frame = 0;
  let layerTimer, layerDeadline;
  let requestedLayer = 0;
  let layerInFlight = false;
  let pendingLayer;
  let applied;
  let singleLayer = false;
  let showGrid = true;
  const scene = new Scene();
  const material = new MeshLambertMaterial({
    vertexColors: true,
    alphaTest: 0.1,
    side: DoubleSide,
  });
  const translucentMaterial = new MeshLambertMaterial({
    vertexColors: true,
    transparent: true,
    depthWrite: false,
    alphaTest: 1 / 255,
    side: DoubleSide,
    forceSinglePass: true,
  });
  const cleanup = [];
  function listen(target, type, callback, options) {
    target.addEventListener(type, callback, options);
    cleanup.push(() => target.removeEventListener(type, callback, options));
  }
  const materials = createMaterials(root, header, copy, listen, selectMaterial);
  let selected;
  function displayFilter(entry) {
    selected = entry;
    materials.setFilter(entry);
    filter.hidden = !entry;
    if (entry) {
      filter.replaceChildren(
        icon("locate"),
        element("span", "", copy.isolate + " " + entry.label),
        icon("close")
      );
    }
  }
  function selectMaterial(entry) {
    displayFilter(entry);
    requestLayer();
  }
  listen(filter, "click", () => {
    selectMaterial();
    renderer.domElement.focus({ preventScroll: true });
  });

  function destroy() {
    if (stopped) {
      return;
    }
    stopped = true;
    initialMesh = cells = undefined;
    cancelAnimationFrame(frame);
    clearTimeout(layerTimer);
    clearTimeout(layerDeadline);
    cleanup.forEach((remove) => remove());
    resizeObserver?.disconnect();
    worker?.terminate();
    navigation?.destroy();
    inspector?.destroy();
    mesh?.geometry.dispose();
    grid?.geometry.dispose();
    grid?.material.dispose();
    material.dispose();
    translucentMaterial.dispose();
    sorter = undefined;
    texture?.dispose();
    bitmap?.close();
    renderer?.dispose();
    renderer?.forceContextLoss();
    root.remove();
  }

  function fail(category) {
    if (stopped) {
      return;
    }
    destroy();
    onError(category);
  }

  async function loadTexture() {
    try {
      const binary = atob(ATLAS_IMAGE_BASE64);
      const bytes = new Uint8Array(binary.length);
      for (let index = 0; index < binary.length; index++) {
        bytes[index] = binary.charCodeAt(index);
      }
      const decoded = await createImageBitmap(
        new Blob([bytes], { type: "image/png" }),
        {
          imageOrientation: "flipY",
          premultiplyAlpha: "none",
          colorSpaceConversion: "none",
        }
      );
      if (stopped) {
        decoded.close();
        return;
      }
      bitmap = decoded;
      if (
        bitmap.width !== ATLAS_SIZE[0] ||
        bitmap.height !== ATLAS_SIZE[1] ||
        Math.max(bitmap.width, bitmap.height) >
          renderer.capabilities.maxTextureSize
      ) {
        fail("configuration");
        return;
      }
      texture = new Texture(bitmap);
      texture.colorSpace = SRGBColorSpace;
      texture.magFilter = NearestFilter;
      texture.minFilter = NearestFilter;
      texture.generateMipmaps = false;
      texture.flipY = false;
      texture.needsUpdate = true;
      material.map = translucentMaterial.map = texture;
      if (initialMesh) {
        receiveMesh(initialMesh);
        initialMesh = undefined;
      }
    } catch {
      fail("configuration");
    }
  }

  function render() {
    frame = 0;
    if (stopped || document.hidden || !ready) {
      return;
    }
    const camera = navigation.camera;
    if (sorter) {
      camera.updateMatrixWorld();
      if (sorter.update(camera.matrixWorldInverse.elements)) {
        mesh.geometry.index.clearUpdateRanges();
        mesh.geometry.index.addUpdateRange(sorter.offset, sorter.count);
        mesh.geometry.index.needsUpdate = true;
      }
    }
    renderer.render(scene, camera);
  }
  function invalidate() {
    if (!stopped && !frame && !document.hidden) {
      frame = requestAnimationFrame(render);
    }
  }
  let previousWidth, previousHeight;
  function resize() {
    if (stopped) {
      return;
    }
    const { width, height } = viewport.getBoundingClientRect();
    if (
      !width ||
      !height ||
      (width === previousWidth && height === previousHeight)
    ) {
      return;
    }
    previousWidth = width;
    previousHeight = height;
    renderer.setSize(width, height, false);
    navigation.resize(width / height);
    invalidate();
  }

  function sendLayer() {
    if (stopped || layerInFlight || !pendingLayer) {
      return;
    }
    clearTimeout(layerTimer);
    layerInFlight = true;
    worker.postMessage({ type: "layer", ...pendingLayer });
    pendingLayer = undefined;
    layerDeadline = setTimeout(() => fail("timeout"), 30000);
  }

  function updateLayerControls() {
    const y = Number(layer.value);
    const complete = !singleLayer && y === Number(layer.max);
    layerValue.textContent = complete
      ? copy.all_layers
      : (singleLayer ? "Y = " : "Y ≤ ") + y;
    layer.setAttribute("aria-valuetext", layerValue.textContent);
    down.disabled = y <= Number(layer.min);
    up.disabled = y >= Number(layer.max);
    all.disabled = complete;
    single.setAttribute("aria-pressed", String(singleLayer));
  }

  function requestLayer(delay = 0) {
    if (!ready) {
      return;
    }
    inspector.clear();
    notice.hidden = true;
    updateLayerControls();
    pendingLayer = {
      id: ++requestedLayer,
      y: Number(layer.value),
      single: singleLayer,
      material: selected?.name,
    };
    root.setAttribute("aria-busy", "true");
    clearTimeout(layerTimer);
    layerTimer = setTimeout(sendLayer, delay);
  }

  function initLayers(bounds) {
    layer.min = String(bounds.min[1]);
    layer.max = String(bounds.max[1] - 1);
    layer.value = layer.max;
    layer.disabled = single.disabled = layer.min === layer.max;
    toolbar.hidden = layer.disabled;
    applied = { y: Number(layer.value), single: false };
    updateLayerControls();
    listen(layer, "input", () => requestLayer(75));
    for (const [control, direction] of [
      [down, -1],
      [up, 1],
    ]) {
      listen(control, "click", () => {
        layer.value = String(Number(layer.value) + direction);
        requestLayer();
      });
    }
    listen(single, "click", () => {
      singleLayer = !singleLayer;
      requestLayer();
    });
    listen(all, "click", () => {
      layer.value = layer.max;
      singleLayer = false;
      requestLayer();
    });
  }

  function initTools(canvas) {
    const reset = button("litematic-reset", copy.reset, "fit");
    const zoomIn = button("litematic-zoom-in", copy.zoom_in, "plus");
    const zoomOut = button("litematic-zoom-out", copy.zoom_out, "minus");
    const gridToggle = button("litematic-grid", copy.grid, "grid");
    gridToggle.setAttribute("aria-pressed", "true");
    tools.append(zoomIn, zoomOut, reset, gridToggle);
    listen(reset, "click", () => navigation.reset());
    listen(zoomIn, "click", () => navigation.zoom(1 / 1.25));
    listen(zoomOut, "click", () => navigation.zoom(1.25));
    listen(gridToggle, "click", () => {
      showGrid = !showGrid;
      grid.visible = showGrid;
      gridToggle.setAttribute("aria-pressed", String(showGrid));
      invalidate();
    });
    if (document.fullscreenEnabled && root.requestFullscreen) {
      const expand = button("litematic-expand", copy.expand, "expand");
      header.append(expand);
      listen(document, "fullscreenchange", () => {
        const full = document.fullscreenElement === root;
        expand.title = full ? copy.shrink : copy.expand;
        expand.setAttribute("aria-label", expand.title);
        expand.replaceChildren(icon(full ? "shrink" : "expand"));
      });
      listen(expand, "click", async () => {
        try {
          if (document.fullscreenElement === root) {
            await document.exitFullscreen();
          } else {
            await root.requestFullscreen();
          }
        } catch {
          // Embedded forums may disallow full screen despite API support.
          expand.hidden = true;
        }
      });
    }
    ["perspective", "front", "side", "top"].forEach((mode) => {
      const view = button("litematic-view-" + mode, copy[mode]);
      view.setAttribute("aria-pressed", String(mode === navigation.mode));
      views.append(view);
      listen(view, "click", () => {
        if (mode !== navigation.mode) {
          navigation.switchView(mode);
          for (const option of views.children) {
            option.setAttribute("aria-pressed", String(option === view));
          }
          const horizontal = mode === "top" || mode === "perspective";
          grid.visible = horizontal && showGrid;
          gridToggle.hidden = !horizontal;
        }
      });
    });
    listen(canvas, "keydown", (event) => {
      if (
        !event.ctrlKey &&
        !event.metaKey &&
        ["+", "=", "-", "Home"].includes(event.key)
      ) {
        event.preventDefault();
        if (event.key === "Home") {
          navigation.reset();
        } else {
          navigation.zoom(event.key === "-" ? 1.2 : 1 / 1.2);
        }
      }
    });
  }

  function showSummary(data) {
    origin = data.bounds.min;
    const box = new Box3(
      new Vector3(),
      new Vector3(...data.bounds.max).sub(new Vector3(...origin))
    );
    const size = box.max;
    summary.append(
      icon("cube"),
      element(
        "strong",
        "",
        data.blockCount.toLocaleString() +
          " " +
          (data.blockCount === 1 ? copy.block : copy.blocks)
      ),
      element("span", "", size.x + " × " + size.y + " × " + size.z)
    );
    summary.dataset.blockCount = String(data.blockCount);
    summary.title = copy.dimensions + " (X × Y × Z)";
    if (data.fallbackBlockCount) {
      note.textContent +=
        " · " +
        data.fallbackBlockCount.toLocaleString() +
        " " +
        (data.fallbackBlockCount === 1
          ? copy.fallback_model
          : copy.fallback_models);
      note.title = data.unsupportedNames.join(", ");
    }
    initLayers(data.bounds);
    materials.init(data, bitmap);
    // Fit actual occupied space including protruding banners. Empty selection
    // margins must not shrink the build. Keep original dimensions and Y range.
    mesh.geometry.computeBoundingBox();
    const framing = data.faceCount ? mesh.geometry.boundingBox : box;
    sphere = framing.getBoundingSphere(new Sphere());
    grid = makeGrid(framing);
    scene.add(grid);
    resize();
    navigation.setBounds(framing);
  }

  function receiveMesh(data) {
    try {
      const geometry = new BufferGeometry();
      geometry.setAttribute("position", new BufferAttribute(data.positions, 3));
      geometry.setAttribute(
        "normal",
        new BufferAttribute(data.normals, 3, true)
      );
      geometry.setAttribute("color", new BufferAttribute(data.colors, 3, true));
      geometry.setAttribute("uv", new BufferAttribute(data.uvs, 2));
      cells = data.cells;
      const opaque = data.opaqueFaceCount;
      const translucent = data.translucentFaceCount;
      sorter = translucent
        ? createTransparentSorter(data.positions, opaque, translucent)
        : undefined;
      if (sorter) {
        geometry.setIndex(new BufferAttribute(sorter.indices, 1));
      }
      geometry.addGroup(0, opaque * 6, 0);
      if (translucent) {
        geometry.addGroup(opaque * 6, translucent * 6, 1);
      }
      if (mesh) {
        scene.remove(mesh);
        mesh.geometry.dispose();
      }
      mesh = new Mesh(geometry, [material, translucentMaterial]);
      mesh.renderOrder = 2;
      scene.add(mesh);
      root.removeAttribute("aria-busy");
      if (!ready) {
        showSummary(data);
      } else {
        applied = { y: Number(layer.value), single: singleLayer, selected };
        materials.setLayer(applied.y, data.layerCounts);
        grid.position.y =
          (singleLayer ? applied.y - origin[1] : grid.userData.baseY) - 0.02;
      }
      // The complete build encloses subsequent layer cuts. Reuse its sphere
      // so Three need not rescan every vertex while scrubbing.
      geometry.boundingSphere = sphere;
      notice.hidden = data.faceCount > 0;
      notice.textContent =
        data.blockCount === 0 ? copy.materials_empty : copy.empty_layer;
      if (!ready) {
        ready = true;
        cancelAnimationFrame(frame);
        render();
        onReady();
      } else {
        invalidate();
      }
    } catch {
      fail("viewer");
    }
  }

  function onMessage({ data }) {
    if (stopped) {
      return;
    }
    if (data.type === "block") {
      inspector.show(data, origin);
      return;
    }
    if (data.type === "progress" && !ready) {
      onProgress?.(data.phase);
      return;
    }
    if (data.type !== "mesh" && data.type !== "error") {
      return;
    }
    if (data.id > 0) {
      layerInFlight = false;
      clearTimeout(layerDeadline);
    }
    if (data.id !== requestedLayer) {
      sendLayer();
      return;
    }
    if (data.type === "error") {
      if (ready && data.category === "too_complex") {
        // A cross-section can expose more faces than the complete model.
        // Keep the last good view usable and restore its layer controls.
        layer.value = String(applied.y);
        singleLayer = applied.single;
        displayFilter(applied.selected);
        updateLayerControls();
        root.removeAttribute("aria-busy");
        notice.textContent = copy.layer_limit;
        notice.hidden = false;
      } else {
        fail(data.category);
      }
      return;
    }
    if (!texture) {
      initialMesh = data;
      return;
    }
    receiveMesh(data);
  }

  try {
    renderer = new WebGLRenderer({
      antialias: true,
      alpha: true,
      powerPreference: "low-power",
    });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));
    const canvas = renderer.domElement;
    canvas.tabIndex = 0;
    canvas.setAttribute("aria-label", copy.canvas_label);
    viewport.prepend(canvas);
    listen(canvas, "webglcontextlost", (event) => {
      event.preventDefault();
      fail("graphics");
    });
    navigation = createNavigation(canvas, invalidate);
    inspector = createInspector({
      viewport,
      canvas,
      scene,
      copy,
      listen,
      invalidate,
      inspect: () =>
        ready && !layerInFlight && !pendingLayer && cells
          ? { mesh, camera: navigation.camera, cells, worker }
          : null,
    });
    initTools(canvas);
    // Directional contrast and baked contact shading need no shadow passes.
    scene.add(new AmbientLight(0xffffff, 1.24));
    const key = new DirectionalLight(0xfff7e9, 1.45);
    key.position.set(-3, 8, 5);
    const fill = new DirectionalLight(0xe6f3ff, 0.62);
    fill.position.set(5, 3, -4);
    scene.add(key, fill);
    resizeObserver = new ResizeObserver(resize);
    resizeObserver.observe(viewport);
    listen(document, "visibilitychange", invalidate);
    worker = new Worker(workerUrl);
    worker.onerror = () => fail("viewer");
    worker.onmessageerror = () => fail("viewer");
    worker.onmessage = onMessage;
    // Overlap parsing and local atlas decoding. Both must finish before the
    // first draw and both are released even if the dialog closes in between.
    worker.postMessage({ type: "load", buffer }, [buffer]);
    loadTexture();
  } catch {
    fail(renderer ? "viewer" : "graphics");
  }

  return { destroy };
}

globalThis.DiscourseLitematic = { create };
