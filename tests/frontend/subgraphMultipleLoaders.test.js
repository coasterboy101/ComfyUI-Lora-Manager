import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createInteriorNode, createSubgraphHost } from "./utils/fakeSubgraph.js";

const { APP_MODULE, API_MODULE, appMock, extensions, canvasApi } = vi.hoisted(() => {
  const extensions = [];
  return {
    APP_MODULE: new URL("../../scripts/app.js", import.meta.url).pathname,
    API_MODULE: new URL("../../scripts/api.js", import.meta.url).pathname,
    extensions,
    appMock: {
      graph: {},
      canvas: { ds: { scale: 1 }, selected_nodes: {} },
      registerExtension: (extension) => extensions.push(extension),
      extensionManager: {
        toast: { add: () => {} },
        setting: { get: () => undefined, set: async () => {} },
      },
    },
    canvasApi: {
      searchLoraLibrary: vi.fn(),
      fetchLoraDetails: vi.fn(),
      fetchLoraFolderIndex: vi.fn(),
      fetchActiveFilters: vi.fn(),
      countActiveFilters: vi.fn(),
      openLoraManager: vi.fn(),
      recommendedStrength: vi.fn(() => 1),
    },
  };
});

vi.mock(APP_MODULE, () => ({ app: appMock }));
vi.mock(API_MODULE, () => ({
  api: {
    addEventListener: () => {},
    fetchApi: vi.fn(async () => ({ ok: true, json: async () => ({ loras: [] }) })),
  },
}));
vi.mock("../../web/comfyui/lm_styles_loader.js", () => ({ ensureLmStyles: () => {} }));
vi.mock("../../web/comfyui/lora_canvas_api.js", () => canvasApi);
vi.mock("../../web/comfyui/preview_tooltip.js", () => ({
  PreviewTooltip: class {
    show() {}
    hide() {}
    cleanup() {}
  },
  fetchModelPreviewData: vi.fn(async () => null),
}));

import "../../web/comfyui/loras_widget.js";
import { closeQuickPanel, openLoraQuickPanel } from "../../web/comfyui/lora_quick_panel.js";
import { installPromotedHosts } from "../../web/comfyui/subgraph_host_promotion.js";

const createLorasWidget = (node) =>
  extensions
    .find((extension) => extension.name === "LoraManager.LorasWidget")
    .getCustomWidgets()
    .LORAS(node);

/** Two loaders in one subgraph with both lists and both texts promoted. */
function buildTwoLoaders() {
  const loaders = [createInteriorNode(1), createInteriorNode(2)];
  for (const loader of loaders) {
    loader.addWidget("text", "text", "");
    createLorasWidget(loader);
    loader.lorasWidget = loader.widgets.find((widget) => widget.name === "loras");
  }

  const { host, rootGraph } = createSubgraphHost(10, loaders);
  appMock.graph = rootGraph;
  installPromotedHosts(host);

  const entry = (name) => [{ name, strength: 1, active: true }];
  const firstText = host.promote(loaders[0], "text", "<lora:first:1>");
  const firstList = host.promote(loaders[0], "loras", entry("first"));
  const secondText = host.promote(loaders[1], "text", "<lora:second:1>");
  const secondList = host.promote(loaders[1], "loras", entry("second"));
  for (const list of [firstList, secondList]) document.body.appendChild(list.element);

  return { host, loaders, firstText, firstList, secondText, secondList };
}

const names = (widget) => widget.value.map((lora) => lora.name);
const flush = async (ms = 0) => {
  await vi.advanceTimersByTimeAsync(ms);
};

describe("several LoRA loaders promoted onto one subgraph node", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    document.body.innerHTML = "";
    localStorage.clear();
    localStorage.setItem("lm:quick-panel:view-mode", "flat");
    const item = { relativePath: "picked.safetensors", modelName: "Picked" };
    canvasApi.searchLoraLibrary.mockResolvedValue([item]);
    canvasApi.fetchLoraFolderIndex.mockResolvedValue({ count: 1, folders: {}, items: [item] });
    canvasApi.fetchActiveFilters.mockResolvedValue(null);
    canvasApi.countActiveFilters.mockReturnValue(0);
    canvasApi.fetchLoraDetails.mockResolvedValue({ model_name: "Picked" });
  });

  afterEach(() => {
    closeQuickPanel();
    vi.useRealTimers();
  });

  it("mirrors the second list into the second text widget", async () => {
    const { firstText, secondText, secondList } = buildTwoLoaders();

    secondList.element.querySelector(".lm-lora-model-strength-input").value = "0.50";
    secondList.element
      .querySelector(".lm-lora-model-strength-input")
      .dispatchEvent(new Event("change"));
    await flush(500);

    expect(secondText.value).toBe("<lora:second:0.50>");
    expect(firstText.value).toBe("<lora:first:1>");
  });

  async function pickFrom(list) {
    list.element.querySelector(".lm-lora-add-button").click();
    await flush(500);
    document
      .querySelector(".lm-quick__search")
      .dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    await flush(500);
  }

  it("adds a picked LoRA to the list whose Add LoRA button was clicked", async () => {
    const { firstList, secondList } = buildTwoLoaders();

    await pickFrom(secondList);

    expect(names(secondList)).toEqual(["second", "picked"]);
    expect(names(firstList)).toEqual(["first"]);
  });

  it("retargets an open picker when another list's button is clicked", async () => {
    const { firstList, secondList } = buildTwoLoaders();

    firstList.element.querySelector(".lm-lora-add-button").click();
    await flush(500);
    await pickFrom(secondList);

    expect(names(secondList)).toEqual(["second", "picked"]);
    expect(names(firstList)).toEqual(["first"]);
  });

  it("offers each promoted list as its own picker target", async () => {
    const { firstList, secondList } = buildTwoLoaders();

    firstList.element.querySelector(".lm-lora-add-button").click();
    await flush(500);
    const select = document.querySelector(".lm-quick__target");
    expect([...select.options].map((option) => option.textContent)).toEqual([
      "Subgraph (#10) · loras",
      "Subgraph (#10) · loras_1",
    ]);
    select.value = "1";
    select.dispatchEvent(new Event("change"));
    await flush(500);
    document
      .querySelector(".lm-quick__search")
      .dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    await flush(500);

    expect(names(secondList)).toEqual(["second", "picked"]);
    expect(names(firstList)).toEqual(["first"]);
  });

  const targetLabels = () =>
    [...document.querySelector(".lm-quick__target").options].map((option) => option.textContent);

  const pressEnter = async () => {
    document
      .querySelector(".lm-quick__search")
      .dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    await flush(500);
  };

  it("keeps a loader that is not promoted as a target", async () => {
    const { loaders, firstList } = buildTwoLoaders();
    const plain = createInteriorNode(3);
    createLorasWidget(plain);
    plain.lorasWidget = plain.widgets[0];
    plain.graph = loaders[0].graph;
    loaders[0].graph._nodes.push(plain);

    firstList.element.querySelector(".lm-lora-add-button").click();
    await flush(500);

    expect(targetLabels()).toEqual([
      "Subgraph (#10) · loras",
      "Subgraph (#10) · loras_1",
      "Loader 3 (#3)",
    ]);
  });

  it("redirects a click on an inactive interior list to its promoted list", async () => {
    const { loaders, firstList, secondList } = buildTwoLoaders();
    document.body.appendChild(loaders[1].lorasWidget.element);

    await pickFrom(loaders[1].lorasWidget);

    expect(names(secondList)).toEqual(["second", "picked"]);
    expect(names(firstList)).toEqual(["first"]);
    expect(names(loaders[1].lorasWidget)).not.toContain("picked");
  });

  it("defaults to the promoted list of a selected interior loader", async () => {
    const { loaders, firstList, secondList } = buildTwoLoaders();
    appMock.canvas.selected_nodes = { 2: loaders[1] };

    openLoraQuickPanel();
    await flush(500);
    await pressEnter();
    appMock.canvas.selected_nodes = {};

    expect(names(secondList)).toEqual(["second", "picked"]);
    expect(names(firstList)).toEqual(["first"]);
  });

  it("follows the last target when it becomes promoted while the picker is open", async () => {
    const { host, loaders } = buildTwoLoaders();
    const late = createInteriorNode(3);
    createLorasWidget(late);
    late.lorasWidget = late.widgets[0];
    late.graph = loaders[0].graph;
    loaders[0].graph._nodes.push(late);

    openLoraQuickPanel({ node: late });
    await flush(500);
    const promoted = host.promote(late, "loras", []);
    await pressEnter();

    expect(names(promoted)).toEqual(["picked"]);
    expect(names(late.lorasWidget)).toEqual([]);
  });

  it("leaves out a promoted list that is wired to another node outside", async () => {
    const { host, firstList } = buildTwoLoaders();
    host.inputs.find((input) => input.name === "loras_1").link = 99;

    firstList.element.querySelector(".lm-lora-add-button").click();
    await flush(500);

    expect(targetLabels()).toEqual(["Subgraph (#10)"]);
  });
});
