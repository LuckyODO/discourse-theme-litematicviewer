import {
  attachmentURL,
  decorateAttachments,
} from "/javascripts/discourse/lib/litematic-attachments.js";
import { createViewerSession } from "/javascripts/discourse/lib/litematic-viewer-session.js";

const params = new URLSearchParams(location.search);
if (params.has("special")) {
  const attachment = document.querySelector(".cooked a.attachment");
  attachment.href = "/uploads/short-url/special";
  attachment.textContent = "特殊方块与旗帜.litematic";
  attachment.setAttribute("data-orig-filename", "特殊方块与旗帜.litematic");
}
if (params.has("showcase")) {
  const attachment = document.querySelector(".cooked a.attachment");
  attachment.href = "/uploads/short-url/showcase";
  attachment.textContent = "原版模型与透明效果.litematic";
  attachment.setAttribute("data-orig-filename", "原版模型与透明效果.litematic");
}
if (params.has("english")) {
  document.documentElement.lang = "en";
}
const modal = document.querySelector("dialog");
const stage = document.querySelector(".litematic-preview__stage");
const status = document.querySelector(".litematic-preview__status");
const text = document.querySelector("#status-text");
const progress = document.querySelector("#progress");
const retry = document.querySelector("#retry");
let session;
let selected;
let rendererPromise;
window.previewEvents = [];

function loadRenderer() {
  if (window.DiscourseLitematic) {
    return Promise.resolve(window.DiscourseLitematic);
  }
  if (!rendererPromise) {
    rendererPromise = new Promise((resolve, reject) => {
      const script = document.createElement("script");
      script.src = "/assets/litematic-renderer.js";
      script.onload = () => resolve(window.DiscourseLitematic);
      script.onerror = () => {
        script.remove();
        rendererPromise = undefined;
        reject(new Error("The bundled renderer could not be loaded"));
      };
      document.head.append(script);
    });
  }
  return rendererPromise;
}

function close() {
  session?.destroy();
  session = undefined;
  modal.close();
  selected?.anchor.parentElement
    ?.querySelector(".litematic-attachment__preview")
    ?.focus();
}

function open(item) {
  selected = item;
  session?.destroy();
  const { anchor, name } = item;
  document.querySelector("#preview-title").textContent = name;
  const download = document.querySelector(".litematic-preview__download");
  download.href = attachmentURL(anchor);
  download.download = name;
  if (!modal.open) {
    modal.showModal();
  }
  const source = new URL(attachmentURL(anchor));
  if (params.has("slow")) {
    source.searchParams.set("slow", "1");
  }
  session = createViewerSession({
    container: stage,
    url: source.href,
    workerUrl: "/assets/litematic-worker.js",
    loadRenderer,
    maxBytes: params.has("small") ? 16 : 32 * 1024 * 1024,
    timeoutMs: params.has("timeout") ? 300 : 90000,
    theme: params.get("theme") || "light",
    labels: params.has("english")
      ? {}
      : {
          canvas_label: "可交互的 3D 预览",
          reset: "重置视角",
          zoom_in: "放大",
          zoom_out: "缩小",
          layer: "分层",
          all_layers: "全部层",
          materials: "材料",
          materials_scope: "完整投影",
          materials_empty: "此投影没有方块。",
          grid: "网格",
          expand: "全屏",
          shrink: "退出全屏",
          perspective: "3D",
          front: "正面",
          side: "侧面",
          top: "俯视",
          view: "视图",
          single_layer: "单层",
          layer_down: "降低一层",
          layer_up: "升高一层",
          empty_layer: "这一层没有可见方块。",
          layer_limit: "这一层过于复杂，已保留上一视图。",
          search: "搜索名称或方块 ID",
          no_matches: "没有匹配的方块。",
          isolate: "只看",
          clear_filter: "显示全部材料",
          material_type: "种方块",
          types: "种方块",
          previous_page: "上一页",
          next_page: "下一页",
          clear_selection: "取消选择",
          block: "个方块",
          blocks: "个方块",
          dimensions: "尺寸",
          basic_models: "原版方块模型与材质",
          fallback_model: "个方块使用后备模型",
          fallback_models: "个方块使用后备模型",
        },
    onStatus(event) {
      window.previewEvents.push(event);
      modal.dataset.state = event.state;
      modal.dataset.error = event.error || "";
      status.hidden = event.state === "ready";
      retry.hidden = event.state !== "error";
      progress.hidden = event.state === "error";
      text.textContent =
        event.state === "error"
          ? `预览暂不可用（${event.error}），仍可下载文件。`
          : event.phase === "download"
            ? "正在下载投影文件…"
            : event.phase === "parse"
              ? "正在读取方块数据…"
              : event.phase === "mesh"
                ? "正在生成模型…"
                : "正在准备 3D 预览…";
      if (Number.isFinite(event.progress)) {
        progress.max = 100;
        progress.value = event.progress;
      } else {
        progress.removeAttribute("value");
      }
    },
  });
}

document.querySelector("#close").addEventListener("click", close);
modal.addEventListener("cancel", (event) => {
  event.preventDefault();
  close();
});
retry.addEventListener("click", () => open(selected));
const options = {
  labels: { preview: "3D 预览", download: "下载" },
  onPreview: open,
};
let restore = decorateAttachments(document.querySelector(".cooked"), options);
window.redecorate = () => {
  restore();
  restore = decorateAttachments(document.querySelector(".cooked"), options);
};
window.addEventListener("pagehide", () => session?.destroy());
