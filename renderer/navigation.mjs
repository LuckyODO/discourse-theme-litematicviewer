import {
  MathUtils,
  MOUSE,
  OrthographicCamera,
  PerspectiveCamera,
  TOUCH,
  Vector3,
} from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";

const VIEWS = {
  perspective: [1, 0.88, 1.3],
  front: [0, 0, 1],
  side: [1, 0, 0],
  top: [0, 1, 0],
};

// Fit all eight corners in camera space, with perspective depth taken into
// account. Center the projected silhouette, not the containing sphere.
export function perspectivePose(box, direction, verticalFov, aspect) {
  const target = box.getCenter(new Vector3());
  const right = new Vector3()
    .crossVectors(new Vector3(0, 1, 0), direction)
    .normalize();
  const up = new Vector3().crossVectors(direction, right);
  const ySlope = Math.tan(MathUtils.degToRad(verticalFov / 2)) * 0.84;
  const xSlope = ySlope * aspect;
  const corner = new Vector3();
  let left = Infinity,
    bottom = Infinity,
    top = -Infinity,
    rightEdge = -Infinity;
  for (const x of [box.min.x, box.max.x]) {
    for (const y of [box.min.y, box.max.y]) {
      for (const z of [box.min.z, box.max.z]) {
        corner.set(x, y, z).sub(target);
        const horizontal = corner.dot(right);
        const vertical = corner.dot(up);
        const depth = corner.dot(direction);
        left = Math.min(left, horizontal - depth * xSlope);
        rightEdge = Math.max(rightEdge, horizontal + depth * xSlope);
        bottom = Math.min(bottom, vertical - depth * ySlope);
        top = Math.max(top, vertical + depth * ySlope);
      }
    }
  }
  target
    .addScaledVector(right, (rightEdge + left) / 2)
    .addScaledVector(up, (top + bottom) / 2);
  const distance = Math.max(
    0.5,
    (rightEdge - left) / (2 * xSlope),
    (top - bottom) / (2 * ySlope)
  );
  return { target, distance };
}

/** Orthographic views stay axis-aligned and pan with one finger. The free
 * camera and every elevation keep independent pan/zoom while switching. */
export function createNavigation(canvas, invalidate) {
  let box, camera, controls;
  let mode = "perspective";
  let aspect = 1;
  let pristine = true;
  const poses = new Map();

  function frame() {
    if (!box) {
      return;
    }
    const size = box.getSize(new Vector3());
    const radius = Math.max(1, size.length() / 2);
    const direction = new Vector3(...VIEWS[mode]).normalize();
    if (camera.isPerspectiveCamera) {
      camera.aspect = aspect;
      const { target, distance } = perspectivePose(
        box,
        direction,
        camera.fov,
        aspect
      );
      camera.near = Math.max(0.005, radius / 2000);
      camera.far = Math.max(radius * 100, distance * 10);
      controls.minDistance = Math.max(0.1, radius / 250);
      controls.maxDistance = distance * 8;
      controls.target.copy(target);
      camera.position.copy(target).addScaledVector(direction, distance);
    } else {
      const width = mode === "side" ? size.z : size.x;
      const height = mode === "top" ? size.z : size.y;
      const extent = Math.max(0.5, height, width / aspect) / (2 * 0.84);
      camera.left = -extent * aspect;
      camera.right = extent * aspect;
      camera.top = extent;
      camera.bottom = -extent;
      camera.near = 0.01;
      camera.far = radius * 10;
      camera.zoom = 1;
      controls.minZoom = 0.125;
      controls.maxZoom = Math.max(12, extent * 4);
      box.getCenter(controls.target);
      camera.position
        .copy(controls.target)
        .addScaledVector(direction, radius * 3);
    }
    camera.updateProjectionMatrix();
    controls.update();
    pristine = true;
    invalidate();
  }

  function switchView(next) {
    if (controls) {
      if (!pristine) {
        poses.set(mode, {
          position: camera.position.clone(),
          target: controls.target.clone(),
          zoom: camera.zoom,
        });
      } else {
        poses.delete(mode);
      }
      controls.dispose();
    }
    mode = next;
    camera =
      mode === "perspective"
        ? new PerspectiveCamera(32, aspect, 0.01, 10000)
        : new OrthographicCamera();
    if (mode === "top") {
      // North (-Z) is up in plan view, east (+X) is right.
      camera.up.set(0, 0, -1);
    }
    controls = new OrbitControls(camera, canvas);
    controls.screenSpacePanning = true;
    controls.zoomToCursor = true;
    if (camera.isOrthographicCamera) {
      controls.enableRotate = false;
      controls.mouseButtons.LEFT = MOUSE.PAN;
      controls.touches.ONE = TOUCH.PAN;
    }
    controls.listenToKeyEvents(canvas);
    controls.addEventListener("change", () => {
      pristine = false;
      invalidate();
    });
    frame();
    const saved = poses.get(mode);
    if (saved) {
      camera.position.copy(saved.position);
      camera.zoom = saved.zoom;
      controls.target.copy(saved.target);
      camera.updateProjectionMatrix();
      controls.update();
      pristine = false;
    }
  }

  function zoom(factor) {
    if (!box) {
      return;
    }
    if (camera.isOrthographicCamera) {
      camera.zoom = MathUtils.clamp(
        camera.zoom / factor,
        controls.minZoom,
        controls.maxZoom
      );
      camera.updateProjectionMatrix();
    } else {
      const offset = camera.position.clone().sub(controls.target);
      offset.setLength(
        MathUtils.clamp(
          offset.length() * factor,
          controls.minDistance,
          controls.maxDistance
        )
      );
      camera.position.copy(controls.target).add(offset);
    }
    controls.update();
    pristine = false;
    invalidate();
  }

  function resize(ratio) {
    if (ratio === aspect) {
      return;
    }
    aspect = ratio;
    if (pristine) {
      frame();
    } else {
      if (camera.isPerspectiveCamera) {
        camera.aspect = aspect;
      } else {
        camera.right = camera.top * aspect;
        camera.left = -camera.right;
      }
      camera.updateProjectionMatrix();
    }
  }

  switchView(mode);
  return {
    get camera() {
      return camera;
    },
    get mode() {
      return mode;
    },
    setBounds(bounds) {
      box = bounds;
      frame();
    },
    reset: frame,
    switchView,
    zoom,
    resize,
    destroy: () => controls.dispose(),
  };
}
