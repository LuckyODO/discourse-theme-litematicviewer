/* eslint-disable qunit/require-expect -- These are Playwright tests, not QUnit tests. */
import { expect, test } from "@playwright/test";
import { encodeLitematicFixture } from "../fixtures/litematic-fixture.mjs";

async function open(page, query = "") {
  await page.goto("/" + query);
  await page.locator(".litematic-attachment__preview").click();
  await expect(page.locator("dialog")).toHaveAttribute("data-state", "ready");
}

async function settled(page) {
  await expect(page.locator(".litematic-viewer")).not.toHaveAttribute(
    "aria-busy",
    "true"
  );
  await page.evaluate(
    () =>
      new Promise((resolve) =>
        requestAnimationFrame(() => requestAnimationFrame(resolve))
      )
  );
}

async function observe(page) {
  await page.addInitScript(() => {
    const NativeWorker = window.Worker;
    window.stats = { meshes: [], inspections: 0, uploads: 0, draws: 0 };
    window.Worker = class extends NativeWorker {
      constructor(...args) {
        super(...args);
        this.addEventListener("message", ({ data }) => {
          if (data.type === "mesh") {
            window.stats.meshes.push({
              id: data.id,
              faces: data.faceCount,
              materials: data.materials?.length,
              normals: data.normals.constructor.name,
              colors: data.colors.constructor.name,
              total: data.layerCounts?.reduce((a, b) => a + b, 0),
            });
          } else if (data.type === "block") {
            window.stats.inspections++;
          }
        });
      }
    };
    const proto = WebGL2RenderingContext.prototype;
    const update = proto.bufferSubData;
    proto.bufferSubData = function (target, ...args) {
      if (target === this.ELEMENT_ARRAY_BUFFER) {
        window.stats.uploads++;
      }
      return update.call(this, target, ...args);
    };
    const render = proto.clear;
    proto.clear = function (...args) {
      window.stats.draws++;
      return render.apply(this, args);
    };
  });
}

test("orthographic views pan, retain independent zoom, restore the 3D camera, and stay idle", async ({
  page,
}) => {
  await observe(page);
  await open(page, "?showcase=1");
  const canvas = page.locator(".litematic-canvas > canvas");
  const phases = await page.evaluate(() =>
    window.previewEvents.map((e) => e.phase)
  );
  expect(phases).toContain("parse");
  expect(phases).toContain("mesh");
  // Floating tools sit over this rectangle. Exclude hover/focus transitions
  // when comparing the WebGL output after a camera round trip.
  const capture = async () => {
    await settled(page);
    return canvas.screenshot({
      style: ".litematic-tools { visibility:hidden; }",
    });
  };
  const original = await capture();
  const initial = await page.evaluate(() => window.stats);
  expect(initial.meshes[0].normals).toBe("Int8Array");
  expect(initial.meshes[0].colors).toBe("Uint8Array");
  await page.locator(".litematic-zoom-in").click();
  await settled(page);
  const zoomed = await capture();
  expect(zoomed.equals(original)).toBe(false);
  expect(await page.evaluate(() => window.stats.uploads)).toBe(initial.uploads);
  for (const name of ["front", "side", "top"]) {
    const tab = page.locator(".litematic-view-" + name);
    await tab.click();
    await expect(tab).toHaveAttribute("aria-pressed", "true");
    expect((await capture()).equals(zoomed)).toBe(false);
  }
  const plan = await capture();
  const box = await canvas.boundingBox();
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(
    box.x + box.width / 2 + 40,
    box.y + box.height / 2 + 30,
    { steps: 6 }
  );
  await page.mouse.up();
  const panned = await capture();
  expect(panned.equals(plan)).toBe(false);
  await expect(page.locator(".litematic-inspector")).toBeHidden();
  expect(await page.evaluate(() => window.stats.inspections)).toBe(0);
  await page.locator(".litematic-view-perspective").click();
  expect((await capture()).equals(zoomed)).toBe(true);
  await page.locator(".litematic-view-top").click();
  expect((await capture()).equals(panned)).toBe(true);
  await page.locator(".litematic-reset").click();
  expect((await capture()).equals(plan)).toBe(true);
  await page.locator(".litematic-grid").click();
  await expect(page.locator(".litematic-grid")).toHaveAttribute(
    "aria-pressed",
    "false"
  );
  expect((await capture()).equals(plan)).toBe(false);
  await settled(page);
  const before = await page.evaluate(() => window.stats);
  await page.evaluate(
    () =>
      new Promise((resolve) => {
        let n = 0;
        function check() {
          if (++n === 8) {
            resolve();
          } else {
            requestAnimationFrame(check);
          }
        }
        requestAnimationFrame(check);
      })
  );
  expect(await page.evaluate(() => window.stats.draws)).toBe(before.draws);
  expect(before.meshes).toHaveLength(1);
});

test("selecting a face reads its coordinates, while changing layer clears the selection", async ({
  page,
}, testInfo) => {
  await observe(page);
  await open(page);
  await page.locator(".litematic-view-top").click();
  const canvas = page.locator(".litematic-canvas > canvas");
  if (testInfo.project.name === "mobile") {
    await canvas.tap();
  } else {
    await canvas.click();
  }
  const info = page.locator(".litematic-inspector");
  await expect(info).toBeVisible();
  await expect(info).toContainText("红色混凝土");
  await expect(info).toContainText("red_concrete");
  await expect(info).toContainText("X 4 Y 6 Z 4");
  await page.locator(".litematic-down").click();
  await settled(page);
  await expect(info).toBeHidden();
  await canvas.click();
  await expect(info).toContainText("X 4 Y 5 Z 4");
  await page.getByRole("button", { name: "取消选择" }).click();
  await expect(info).toBeHidden();
  await expect(canvas).toBeFocused();
  const stats = await page.evaluate(() => window.stats);
  expect(stats.inspections).toBe(2);
  expect(stats.meshes[0].materials).toBe(5);
  expect(stats.meshes[1].materials).toBeUndefined();
});

test("details stay readable without obscuring the tapped end of a tall build", async ({
  page,
}) => {
  const bytes = encodeLitematicFixture({
    name: "Column",
    regionName: "Column",
    size: { x: 1, y: 15, z: 1 },
    palette: ["air", { name: "oak_log", properties: { axis: "y" } }],
    blocks: new Array(15).fill(1),
  });
  await page.route("**/uploads/short-url/pavilion", (route) =>
    route.fulfill({ body: bytes, contentType: "application/octet-stream" })
  );
  await open(page);
  await page.locator(".litematic-view-front").click();
  const info = page.locator(".litematic-inspector");
  const canvas = page.locator(".litematic-canvas > canvas");
  for (const [width, height] of [
    [320, 568],
    [568, 320],
  ]) {
    await page.setViewportSize({ width, height });
    await settled(page);
    const box = await canvas.boundingBox();
    for (const [fraction, y] of [
      [0.89, 0],
      [0.11, 14],
    ]) {
      const hit = { x: box.width / 2, y: box.height * fraction };
      await canvas.click({ position: hit });
      await expect(info).toBeVisible();
      await expect(info).toContainText("X 0 Y " + y + " Z 0");
      await expect(info).toContainText("axis=y");
      const card = await info.boundingBox();
      expect(card.y).toBeGreaterThanOrEqual(box.y);
      expect(card.y + card.height).toBeLessThanOrEqual(box.y + box.height + 1);
      expect(
        card.y > box.y + hit.y || card.y + card.height < box.y + hit.y
      ).toBe(true);
      expect(
        await info.evaluate((node) => node.scrollHeight - node.clientHeight)
      ).toBeLessThanOrEqual(1);
      await info.getByRole("button", { name: "取消选择" }).click();
      await expect(info).toBeHidden();
    }
  }
});

test("material search, isolation, stepping and independent layer counts work together", async ({
  page,
}) => {
  await observe(page);
  await open(page);
  const materials = page.locator(".litematic-materials__toggle");
  const rows = page.locator(".litematic-materials__list li");
  const search = page.getByRole("searchbox");
  await page.locator(".litematic-single").click();
  await settled(page);
  await expect(page.locator(".litematic-layer-value")).toHaveText("Y = 6");
  await expect(page.locator(".litematic-up")).toBeDisabled();
  await materials.click();
  await expect(rows).toHaveCount(5);
  await expect(rows.filter({ hasText: "red_concrete" })).toContainText("74");
  await page.locator(".litematic-materials__meta").getByText("Y = 6").click();
  await expect(rows).toHaveCount(1);
  await expect(rows.first()).toContainText("25");
  await page
    .locator(".litematic-materials__meta")
    .getByRole("button", { name: "完整投影" })
    .click();
  await search.fill("草方块");
  await expect(rows).toHaveCount(1);
  await expect(rows.locator("canvas")).toHaveCount(1);
  await search.fill("GRASS BLOCK");
  await expect(rows.first()).toContainText("草方块");
  await rows.first().getByRole("button").click();
  await settled(page);
  await expect(page.locator(".litematic-filter")).toContainText("草方块");
  await expect(page.locator(".litematic-viewer__notice")).toBeVisible();
  await page.locator(".litematic-all").click();
  await settled(page);
  await expect(page.locator(".litematic-viewer__notice")).toBeHidden();
  await expect(page.locator(".litematic-single")).toHaveAttribute(
    "aria-pressed",
    "false"
  );
  const stats = await page.evaluate(() => window.stats);
  expect(stats.meshes[1].total).toBe(25);
  expect(stats.meshes[2].total).toBe(25);
  expect(stats.meshes[2].faces).toBe(0);
  // Top and bottom, plus the base texture and grass overlay on each side.
  expect(stats.meshes[3].faces).toBe(2 * 9 * 9 + 2 * 4 * 9);
  await page.locator(".litematic-filter").click();
  await settled(page);
  expect(await page.evaluate(() => window.stats.meshes.at(-1).faces)).toBe(
    stats.meshes[0].faces
  );
  await page.locator(".litematic-down").click();
  await settled(page);
  await expect(page.locator(".litematic-layer-value")).toHaveText("Y ≤ 5");
  await page.locator(".litematic-up").click();
  await settled(page);
  await expect(page.locator(".litematic-layer-value")).toHaveText("全部层");
});

test("a rejected cross-section keeps the prior mesh, layer and download usable", async ({
  page,
}) => {
  await page.addInitScript(() => {
    const NativeWorker = window.Worker;
    let reject = true;
    window.Worker = class extends NativeWorker {
      postMessage(data, ...args) {
        if (data.type === "layer" && reject) {
          reject = false;
          queueMicrotask(() =>
            this.dispatchEvent(
              new MessageEvent("message", {
                data: { type: "error", category: "too_complex", id: data.id },
              })
            )
          );
          return;
        }
        super.postMessage(data, ...args);
      }
    };
  });
  await open(page);
  await page.locator(".litematic-down").click();
  await expect(page.locator(".litematic-viewer__notice")).toContainText("保留");
  await expect(page.locator(".litematic-layer")).toHaveValue("6");
  await expect(page.locator(".litematic-canvas > canvas")).toBeVisible();
  await expect(page.locator(".litematic-preview__download")).toBeVisible();
  await page.locator(".litematic-down").click();
  await settled(page);
  await expect(page.locator(".litematic-layer")).toHaveValue("5");
  await expect(page.locator(".litematic-viewer__notice")).toBeHidden();
});

test("a one-block schematic uses singular English labels and hides layer controls", async ({
  page,
}) => {
  const bytes = encodeLitematicFixture({
    name: "Single block",
    regionName: "Test",
    size: { x: 1, y: 1, z: 1 },
    palette: ["air", "example:sample_block"],
    blocks: [1],
  });
  await page.route("**/uploads/short-url/pavilion", (route) =>
    route.fulfill({ body: bytes, contentType: "application/octet-stream" })
  );
  await open(page, "?english=1");
  const summary = page.locator(".litematic-model-summary");
  await expect(summary.locator("strong")).toHaveText("1 block");
  await expect(summary.locator("span")).toHaveText("1 × 1 × 1");
  await expect(page.locator(".litematic-model-note")).toContainText(
    "1 block uses a fallback model"
  );
  await expect(page.locator(".litematic-layer")).toBeDisabled();
  await expect(page.locator(".litematic-viewer__toolbar")).toBeHidden();
  await page.locator(".litematic-materials__toggle").click();
  await expect(page.locator(".litematic-materials__matches")).toHaveText(
    "1 type"
  );
});

test("empty planes, English labels and dark mode survive compact and landscape layouts", async ({
  page,
}) => {
  const bytes = encodeLitematicFixture({
    name: "Empty middle layer",
    regionName: "Tall",
    size: { x: 1, y: 3, z: 1 },
    palette: ["air", "stone", "glass"],
    blocks: [1, 0, 2],
  });
  await page.route("**/uploads/short-url/pavilion", (route) =>
    route.fulfill({ body: bytes, contentType: "application/octet-stream" })
  );
  await page.setViewportSize({ width: 320, height: 568 });
  await open(page, "?english=1&theme=dark");
  await page
    .locator("#preview-title")
    .evaluate((el) => (el.textContent = "wall_".repeat(60) + ".litematic"));
  await page.getByRole("button", { name: "Single layer" }).click();
  await page.getByRole("button", { name: "Previous layer" }).click();
  await settled(page);
  await expect(page.locator(".litematic-viewer__notice")).toHaveText(
    "No visible blocks on this layer."
  );
  const toggle = page.locator(".litematic-materials__toggle");
  await toggle.click();
  await page.locator(".litematic-materials__meta").getByText("Y = 1").click();
  await expect(page.locator(".litematic-materials__list")).toHaveText(
    "No visible blocks on this layer."
  );
  await toggle.click();
  for (const [width, height] of [
    [320, 568],
    [568, 320],
    [844, 390],
    [1024, 700],
  ]) {
    await page.setViewportSize({ width, height });
    await settled(page);
    const layout = await page.evaluate(() => {
      const root = document.querySelector(".litematic-viewer");
      return {
        overflows: [
          document.querySelector("dialog"),
          root,
          ...root.children,
        ].map((n) =>
          Math.max(
            n.scrollWidth - n.clientWidth,
            n.scrollHeight - n.clientHeight
          )
        ),
        canvas: root.querySelector(".litematic-canvas").clientHeight,
        color: getComputedStyle(root).backgroundColor,
      };
    });
    expect(Math.max(...layout.overflows)).toBeLessThanOrEqual(1);
    expect(layout.canvas).toBeGreaterThan(75);
    expect(layout.color).toBe("rgb(29, 38, 46)");
  }
  await page.getByRole("button", { name: "All layers" }).click();
  await settled(page);
  await page.locator(".litematic-materials__toggle").click();
  await expect(page.locator(".litematic-materials__list")).toContainText(
    "Stone"
  );
});

test("full screen opens only on demand, exits, and restores the dialog without a second download", async ({
  page,
}) => {
  let downloads = 0;
  page.on("request", (request) => {
    if (request.url().includes("/uploads/short-url/")) {
      downloads++;
    }
  });
  await open(page);
  const toggle = page.locator(".litematic-expand");
  if (await page.evaluate(() => document.fullscreenEnabled)) {
    await toggle.click();
    await expect(toggle).toHaveAttribute("aria-label", "退出全屏");
    expect(
      await page.evaluate(() => document.fullscreenElement?.className)
    ).toBe("litematic-viewer");
    await toggle.click();
    await expect(toggle).toHaveAttribute("aria-label", "全屏");
    await expect(page.locator(".litematic-preview__download")).toBeVisible();
  } else {
    await expect(toggle).toHaveCount(0);
  }
  expect(downloads).toBe(1);
});
