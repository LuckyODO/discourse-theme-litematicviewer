import assert from "node:assert/strict";
import test from "node:test";
import { Box3, PerspectiveCamera, Vector3 } from "three";
import { blockLabel } from "../../renderer/block-labels.mjs";
import { BLOCK_MODELS } from "../../renderer/generated/block-models.mjs";
import { parseLitematic } from "../../renderer/litematic-parser.mjs";
import { buildMesh, createMesher, inspectCell } from "../../renderer/mesh.mjs";
import { perspectivePose } from "../../renderer/navigation.mjs";
import { createLitematicFixture } from "../fixtures/litematic-fixture.mjs";
import { createModelShowcaseFixture } from "../fixtures/model-showcase.mjs";
import { createSpecialShowcaseFixture } from "../fixtures/special-showcase.mjs";

function cube(name, position, properties = {}) {
  return {
    palette: [{ name: "minecraft:" + name, properties }],
    position,
    size: [1, 1, 1],
    blocks: [0],
  };
}

test("single layers expose both cut surfaces and count materials across negative Y regions", () => {
  const regions = [
    cube("stone", [0, -2, 0]),
    cube("stone", [0, -1, 0]),
    cube("stone", [0, 0, 0]),
    cube("oak_log", [1, -1, 0]),
  ];
  const scene = {
    bounds: { min: [0, -2, 0] },
    regions,
    materials: [
      { name: "minecraft:stone", count: 3 },
      { name: "minecraft:oak_log", count: 1 },
    ],
  };
  const mesh = createMesher(scene, { packed: true });
  const full = mesh();
  assert.equal(full.faceCount, 18);
  const single = mesh(-1, true);
  assert.equal(single.faceCount, 10);
  assert.deepEqual([...single.layerCounts], [1, 1]);
  const heights = single.positions.filter((_, i) => i % 3 === 1);
  assert.equal(Math.min(...heights), 1);
  assert.equal(Math.max(...heights), 2);
  assert.equal(mesh(-1).faceCount, 14);
  assert.deepEqual([...mesh(-3, true).layerCounts], [0, 0]);
  assert.equal(mesh(-3, true).faceCount, 0);
  assert.deepEqual(full, mesh());
  assert.equal(mesh(-1, true, "minecraft:stone").faceCount, 6);
  assert.deepEqual(
    [...mesh(-1, true, "minecraft:oak_log").layerCounts],
    [1, 1]
  );
});

test("material isolation reveals an enclosed block without changing the scene or counts", () => {
  const blocks = new Uint8Array(27);
  blocks[13] = 1;
  const scene = {
    bounds: { min: [5, -3, 2] },
    materials: [
      { name: "minecraft:stone", count: 26 },
      { name: "minecraft:redstone_block", count: 1 },
    ],
    regions: [
      {
        position: [5, -3, 2],
        size: [3, 3, 3],
        palette: [
          { name: "minecraft:stone" },
          { name: "minecraft:redstone_block" },
        ],
        blocks,
      },
    ],
  };
  const build = createMesher(scene, { packed: true });
  const full = build();
  assert.equal(full.faceCount, 54);
  assert.ok(!full.cells.includes(13));
  const selected = build(Infinity, false, "minecraft:redstone_block");
  assert.equal(selected.faceCount, 6);
  assert.ok(selected.cells.every((cell) => cell === 13));
  assert.deepEqual(inspectCell(scene, 13).position, [6, -2, 3]);
  assert.equal(build(Infinity, false, "minecraft:stone").faceCount, 60);
  assert.deepEqual(full, build());
});

test("packed source cells identify translucent and opaque faces after batching", () => {
  const scene = {
    regions: [
      cube("glass", [8, -4, 0]),
      cube("oak_log", [8, -4, 1], { axis: "y" }),
    ],
  };
  const mesh = createMesher(scene, { packed: true })();
  assert.equal(mesh.cells.length, mesh.faceCount);
  assert.deepEqual(inspectCell(scene, mesh.cells[0]), {
    name: "minecraft:oak_log",
    properties: { axis: "y" },
    position: [8, -4, 1],
  });
  assert.equal(
    inspectCell(scene, mesh.cells[mesh.opaqueFaceCount]).name,
    "minecraft:glass"
  );
  for (const invalid of [-1, 0.25, 2, Number.MAX_SAFE_INTEGER, NaN]) {
    assert.equal(inspectCell(scene, invalid), undefined);
  }
});

test("the worker layout retains UV and position precision and bounded byte attributes", async () => {
  for (const fixture of [
    createLitematicFixture,
    createModelShowcaseFixture,
    createSpecialShowcaseFixture,
  ]) {
    const scene = await parseLitematic(fixture());
    const samples = new Map();
    const build = createMesher(scene, { packed: true, samples });
    const packed = build();
    const reference = buildMesh(scene);
    assert.equal(packed.faceCount, reference.faceCount);
    assert.equal(packed.normals.constructor, Int8Array);
    assert.equal(packed.colors.constructor, Uint8Array);
    assert.deepEqual(packed.positions, reference.positions);
    assert.deepEqual(packed.uvs, reference.uvs);
    assert.ok(
      packed.normals.every(
        (value, index) =>
          Math.abs(value / 127 - reference.normals[index]) <= 0.004
      )
    );
    assert.ok(
      packed.colors.every(
        (value, index) =>
          Math.abs(value / 255 - reference.colors[index]) <= 0.002
      )
    );
    const bytes = Object.values(packed).reduce(
      (n, a) => n + (a?.byteLength || 0),
      0
    );
    assert.equal(bytes, 160 * packed.faceCount);
    for (const { name } of scene.materials) {
      const sample = samples.get(name);
      assert.ok(sample && sample.every(Number.isFinite), name);
      const [u, v, w, h] = sample;
      assert.ok(
        u >= 0 && v >= 0 && w > 0 && h > 0 && u + w <= 1 && v + h <= 1,
        name
      );
    }
    const layer = build(0, true);
    assert.deepEqual(layer.positions, buildMesh(scene, 0, true).positions);
    assert.deepEqual(packed.positions, build().positions);
  }
});

test("contact shading follows solid neighboring corners and disappears when cut away", () => {
  const scene = {
    regions: [
      cube("stone", [0, 0, 0]),
      cube("stone", [1, 0, 0]),
      cube("stone", [1, 1, 0]),
    ],
  };
  const builder = createMesher(scene);
  const topColors = (mesh) => {
    const values = [];
    for (let offset = 0; offset < mesh.positions.length; offset += 3) {
      if (mesh.normals[offset + 1] === 1 && mesh.positions[offset + 1] === 1) {
        values.push(mesh.colors[offset]);
      }
    }
    return values;
  };
  const lit = topColors(builder());
  assert.ok(Math.min(...lit) < 0.9);
  assert.ok(Math.max(...lit) > 0.95);
  const cut = topColors(builder(0));
  assert.ok(Math.min(...cut) > 0.95);
  scene.regions[2] = cube("glass", [1, 1, 0]);
  assert.ok(Math.min(...topColors(buildMesh(scene))) > 0.95);
});

test("perspective fitting uses the viewport for thin, wide and tall builds", () => {
  for (const size of [
    [1, 25, 10],
    [1000, 1, 1],
    [9, 7, 9],
    [7, 0.1, 65],
  ]) {
    for (const aspect of [0.4, 1, 2.4, 4]) {
      const box = new Box3(
        new Vector3(25, 12, 3),
        new Vector3(25, 12, 3).add(new Vector3(...size))
      );
      const direction = new Vector3(1, 0.88, 1.3).normalize();
      const { target, distance } = perspectivePose(box, direction, 32, aspect);
      const camera = new PerspectiveCamera(32, aspect, 0.01, 100000);
      camera.position.copy(target).addScaledVector(direction, distance);
      camera.lookAt(target);
      camera.updateMatrixWorld();
      let extent = 0;
      for (const x of [box.min.x, box.max.x]) {
        for (const y of [box.min.y, box.max.y]) {
          for (const z of [box.min.z, box.max.z]) {
            const p = new Vector3(x, y, z).project(camera);
            assert.ok(p.z >= -1 && p.z <= 1);
            extent = Math.max(extent, Math.abs(p.x), Math.abs(p.y));
          }
        }
      }
      assert.ok(extent > 0.83 && extent < 0.85);
    }
  }
});

test("the local Chinese block labels cover every bundled ID without fetching a language pack", () => {
  for (const id of Object.keys(BLOCK_MODELS.states)) {
    const block = blockLabel("minecraft:" + id, "zh-CN");
    assert.equal(block.id, id);
    assert.match(block.label, /^(TNT|.*\p{Script=Han}.*)$/u, id);
  }
});

test("block names keep namespaces for modded blocks and distinguish wood and dye families", () => {
  assert.deepEqual(blockLabel("sample:stone", "zh-CN"), {
    label: "sample:stone",
    id: "sample:stone",
  });
  assert.equal(blockLabel("minecraft:hopper", "zh-CN").label, "漏斗");
  assert.equal(
    blockLabel("minecraft:dark_oak_stairs", "zh-CN").label,
    "深色橡木楼梯"
  );
  assert.equal(
    blockLabel("minecraft:white_stained_glass", "zh-CN").label,
    "白色染色玻璃"
  );
  assert.equal(
    blockLabel("minecraft:stone_bricks", "en").label,
    "Stone bricks"
  );
});
