import { Box3, Box3Helper, Raycaster, Vector2 } from "three";
import { blockLabel } from "./block-labels.mjs";
import { button, element } from "./ui.mjs";

/** Pick only on a deliberate tap, never on orbit, pinch or pointer movement.
 * The worker still owns the palette and all block state data. */
export function createInspector({
  viewport,
  canvas,
  scene,
  copy,
  listen,
  invalidate,
  inspect,
}) {
  const panel = element("div", "litematic-inspector");
  panel.hidden = true;
  const info = element("div", "litematic-inspector__info");
  info.setAttribute("role", "status");
  const close = button("", copy.clear_selection, "close");
  panel.append(info, close);
  viewport.append(panel);
  const raycaster = new Raycaster();
  const point = new Vector2();
  const bounds = new Box3();
  const outline = new Box3Helper(bounds, 0xffb52e);
  outline.material.depthTest = false;
  outline.material.depthWrite = false;
  outline.material.transparent = true;
  outline.renderOrder = 3;
  outline.visible = false;
  scene.add(outline);
  let request = 0;
  let start;
  function clear() {
    request++;
    if (outline.visible) {
      outline.visible = false;
      panel.hidden = true;
      invalidate();
    }
  }
  listen(close, "click", () => {
    clear();
    canvas.focus({ preventScroll: true });
  });
  listen(canvas, "pointerdown", (event) => {
    start =
      event.isPrimary && event.button === 0
        ? [event.clientX, event.clientY]
        : null;
  });
  listen(canvas, "pointermove", (event) => {
    if (
      start &&
      Math.hypot(event.clientX - start[0], event.clientY - start[1]) > 5
    ) {
      start = null;
    }
  });
  listen(canvas, "pointercancel", () => {
    start = null;
  });
  listen(canvas, "click", (event) => {
    if (!start) {
      return;
    }
    start = null;
    const state = inspect();
    if (!state) {
      return;
    }
    const { mesh, camera, cells, worker } = state;
    const rect = canvas.getBoundingClientRect();
    point.set(
      ((event.clientX - rect.left) / rect.width) * 2 - 1,
      1 - ((event.clientY - rect.top) / rect.height) * 2
    );
    camera.updateMatrixWorld();
    raycaster.setFromCamera(point, camera);
    const hit = raycaster.intersectObject(mesh, false)[0];
    clear();
    if (hit) {
      // face.a is a source vertex even after transparent indices were sorted.
      const cell = cells[Math.floor(hit.face.a / 6)];
      worker.postMessage({ type: "inspect", id: request, cell });
    }
  });
  return {
    clear,
    show({ id, block }, origin) {
      if (id !== request || !block) {
        return;
      }
      const { label, id: blockId } = blockLabel(
        block.name,
        document.documentElement.lang
      );
      const [x, y, z] = block.position;
      const title = element("strong", "", label);
      title.title = block.name;
      const coords = element(
        "span",
        "litematic-inspector__coords",
        "X " + x + "   Y " + y + "   Z " + z
      );
      info.replaceChildren(title, coords);
      if (blockId !== label) {
        info.append(element("small", "", blockId));
      }
      const properties = Object.entries(block.properties || {}).map(
        ([key, value]) => key + "=" + value
      );
      if (properties.length) {
        info.append(
          element("small", "litematic-inspector__state", properties.join(" · "))
        );
      }
      bounds.min.set(x - origin[0], y - origin[1], z - origin[2]);
      bounds.max.copy(bounds.min).addScalar(1);
      bounds.expandByScalar(0.008);
      // Keep the tapped block clear of the detail card on a small display.
      panel.classList.toggle("litematic-inspector--above", point.y < -0.25);
      outline.visible = true;
      panel.hidden = false;
      invalidate();
    },
    destroy() {
      outline.dispose();
    },
  };
}
