import { parseLitematic } from "./litematic-parser.mjs";
import { createMesher, inspectCell } from "./mesh.mjs";

let scene;
let meshLayer;
let loading = false;
let pendingLayer;
let layerTimer;

function reportError(error, id) {
  self.postMessage({
    type: "error",
    id,
    category: error.category || "invalid",
    message: error.message || "Could not read the schematic.",
  });
}

function sendMesh(id, y, single = false, material) {
  const message = { type: "mesh", id };
  if (!meshLayer) {
    self.postMessage({ type: "progress", phase: "mesh", id });
    const samples = new Map();
    meshLayer = createMesher(scene, { packed: true, samples });
    // Stable metadata and thumbnails travel once, never on each slider step.
    Object.assign(message, {
      bounds: scene.bounds,
      blockCount: scene.blockCount,
      materials: scene.materials,
      samples: scene.materials.map(({ name }) => samples.get(name)),
      version: scene.version,
      name: scene.name,
    });
  }
  const mesh = meshLayer(y, single, material);
  Object.assign(message, mesh);
  const transfers = [];
  for (const value of Object.values(mesh)) {
    if (ArrayBuffer.isView(value) && !transfers.includes(value.buffer)) {
      transfers.push(value.buffer);
    }
  }
  self.postMessage(message, transfers);
}

self.addEventListener("message", async ({ data }) => {
  if (!data || typeof data !== "object") {
    return;
  }
  const id = Number.isSafeInteger(data.id) ? data.id : 0;
  try {
    if (data.type === "load") {
      if (loading || scene) {
        return;
      }
      loading = true;
      self.postMessage({ type: "progress", phase: "parse", id });
      scene = await parseLitematic(data.buffer);
      loading = false;
      sendMesh(id, Infinity);
    } else if (data.type === "inspect" && scene) {
      self.postMessage({
        type: "block",
        id,
        block: inspectCell(scene, data.cell),
      });
    } else if (data.type === "layer" && scene) {
      const y = data.y;
      if (typeof y !== "number" || (!Number.isFinite(y) && y !== Infinity)) {
        return;
      }
      // While one mesh is being built, slider messages can accumulate. Yield
      // once so the queued messages replace each other before the next build.
      pendingLayer = {
        id,
        y,
        single: data.single === true,
        material: data.material,
      };
      if (layerTimer === undefined) {
        layerTimer = setTimeout(() => {
          layerTimer = undefined;
          const layer = pendingLayer;
          pendingLayer = undefined;
          try {
            sendMesh(layer.id, layer.y, layer.single, layer.material);
          } catch (error) {
            reportError(error, layer.id);
          }
        }, 0);
      }
    }
  } catch (error) {
    loading = false;
    reportError(error, id);
  }
});
