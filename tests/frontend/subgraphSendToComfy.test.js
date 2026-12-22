/**
 * "Send to ComfyUI" into loaders whose widgets are promoted to a subgraph node:
 * the update has to land on the promoted widget of the targeted instance.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createInteriorNode, createSubgraphHost } from "./utils/fakeSubgraph.js";

const { APP_MODULE, API_MODULE, appMock, extensions } = vi.hoisted(() => {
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

import "../../web/comfyui/loras_widget.js";
import "../../web/comfyui/lora_loader.js";
import "../../web/comfyui/workflow_registry.js";
import {
  installPromotedHosts,
  registerPromotedHost,
} from "../../web/comfyui/subgraph_host_promotion.js";
import { mergeTextIntoVisibleLoras } from "../../vue-widgets/src/promoted-loras-merge.ts";

const extension = (name) => extensions.find((candidate) => candidate.name === name);

/** A text widget with the promoted copy main.ts builds for it. */
function addTextWidget(node, value = "") {
  const create = (target, name, read, write) => {
    const element = document.createElement("textarea");
    return target.addDOMWidget(name, "AUTOCOMPLETE_TEXT_LORAS", element, {
      getValue: read,
      setValue: write,
    });
  };
  let own = value;
  const widget = create(node, "text", () => own, (next) => { own = next; });
  registerPromotedHost(widget.element, (context) => {
    const host = create(
      context.subgraphNode,
      context.inputName,
      () => context.value.get() ?? "",
      (next) => context.value.set(next),
    );
    host.callback = (next) => {
      if (context.subgraphNode.__lmPromotedWidgetSync) return;
      mergeTextIntoVisibleLoras(context.subgraphNode, context.source.node, next);
    };
    return host;
  });
}

function createLoader(id) {
  const node = createInteriorNode(id);
  node.addInput = function (name) {
    this.inputs.push({ name, link: null });
  };
  addTextWidget(node);
  extension("LoraManager.LorasWidget").getCustomWidgets().LORAS(node);
  const nodeType = { comfyClass: node.comfyClass, prototype: {} };
  extension("LoraManager.LoraLoader").beforeRegisterNodeDef(nodeType, {}, appMock);
  nodeType.prototype.onNodeCreated.call(node);
  return node;
}

const entry = (name, active = true) => ({ name, strength: 1, active });
const names = (widget) => widget.value.map((lora) => lora.name);
const widgetOf = (node, name) => node.widgets.find((widget) => widget.name === name);
const flush = () => vi.advanceTimersByTimeAsync(500);

/** Two loaders in one subgraph, with the given widgets promoted for each. */
function buildLoaders(promoted = ["text", "loras"]) {
  const loaders = [createLoader(1), createLoader(2)];
  const { host, rootGraph } = createSubgraphHost(10, loaders);
  appMock.graph = rootGraph;
  installPromotedHosts(host);

  const shown = loaders.map((loader, index) => {
    const own = index === 0 ? "first" : "second";
    const values = { text: `<lora:${own}:1>`, loras: [entry(own)] };
    widgetOf(loader, "loras").value = values.loras;
    widgetOf(loader, "text").value = values.text;
    return Object.fromEntries(
      ["text", "loras"].map((name) => [
        name,
        promoted.includes(name)
          ? host.promote(loader, name, values[name])
          : widgetOf(loader, name),
      ]),
    );
  });
  return { host, loaders, first: shown[0], second: shown[1] };
}

const send = (nodeId, code, mode = "append") =>
  extension("LoraManager.LoraLoader").handleLoraCodeUpdate({
    node_id: nodeId,
    graph_id: nodeId === -1 ? undefined : "sub",
    lora_code: code,
    mode,
  });

beforeEach(() => {
  vi.useFakeTimers();
  document.body.innerHTML = "";
});
afterEach(() => vi.useRealTimers());

describe("Send to ComfyUI with promoted loader widgets", () => {
  it("appends to the targeted instance's promoted widgets", async () => {
    const { loaders, first, second } = buildLoaders();

    send(2, "<lora:sent:0.8>");
    await flush();

    expect(names(second.loras)).toEqual(["second", "sent"]);
    expect(second.text.value).toContain("<lora:sent:0.8");
    expect(names(first.loras)).toEqual(["first"]);
    expect(first.text.value).toBe("<lora:first:1>");
    // The interior copy is kept in step for serialization.
    expect(names(widgetOf(loaders[1], "loras"))).toEqual(["second", "sent"]);
    expect(widgetOf(loaders[1], "text").value).toContain("<lora:sent:0.80>");
    expect(names(widgetOf(loaders[0], "loras"))).toEqual(["first"]);
  });

  it("replaces the targeted instance's list", async () => {
    const { first, second } = buildLoaders();

    send(2, "<lora:sent:0.8>", "replace");
    await flush();

    expect(names(second.loras)).toEqual(["sent"]);
    expect(second.text.value).toBe("<lora:sent:0.80>");
    expect(names(first.loras)).toEqual(["first"]);
  });

  it("switches on a listed LoRA in the promoted list", async () => {
    const { loaders, second } = buildLoaders();
    second.loras.value = [entry("second", false)];

    send(2, "<lora:second:1>");
    await flush();

    expect(second.loras.value.map((lora) => lora.active)).toEqual([true]);
    expect(widgetOf(loaders[1], "loras").value[0].active).toBe(true);
  });

  for (const promoted of [["loras"], ["text"]]) {
    it(`updates the shown widgets when only ${promoted[0]} is promoted`, async () => {
      const { first, second } = buildLoaders(promoted);

      send(2, "<lora:sent:0.8>");
      await flush();

      expect(names(second.loras)).toEqual(["second", "sent"]);
      expect(second.text.value).toContain("<lora:sent:0.8");
      expect(names(first.loras)).toEqual(["first"]);
    });
  }

  it("gives every instance its own update on a broadcast", async () => {
    const { first, second } = buildLoaders();

    send(-1, "<lora:sent:0.8>");
    await flush();

    expect(names(first.loras)).toEqual(["first", "sent"]);
    expect(names(second.loras)).toEqual(["second", "sent"]);
  });
});

describe("widget updates for promoted widgets", () => {
  function build(comfyClass, widgetName) {
    const nodes = [1, 2].map((id) => {
      const node = createInteriorNode(id, comfyClass);
      node.addWidget("string", widgetName, "old");
      return node;
    });
    const { host, rootGraph } = createSubgraphHost(10, nodes);
    appMock.graph = rootGraph;
    const shown = nodes.map((node) => host.promote(node, widgetName, "old"));
    return { host, nodes, shown };
  }

  async function register() {
    const fetchMock = vi.fn(async () => ({ ok: true }));
    vi.stubGlobal("fetch", fetchMock);
    await extension("LoraManager.WorkflowRegistry").refreshRegistry(true);
    vi.unstubAllGlobals();
    return JSON.parse(fetchMock.mock.calls[0][1].body).nodes;
  }

  const update = (message) =>
    extension("LoraManager.WorkflowRegistry").applyWidgetUpdate({
      node_id: 2,
      graph_id: "sub",
      ...message,
    });

  it("keeps a node with a promoted prompt as a send target", async () => {
    build("Prompt (LoraManager)", "text");

    const registered = await register();

    expect(registered.map((node) => node.capabilities.has_text_widget)).toEqual([true, true]);
  });

  it("drops a promoted prompt that is wired to another node outside", async () => {
    const { host } = build("Prompt (LoraManager)", "text");
    host.inputs[1].link = 99;

    const registered = await register();

    expect(registered.map((node) => node.capabilities.has_text_widget)).toEqual([true, false]);
  });

  it("lists the subgraph node instead of the interior loader it stands in for", async () => {
    build("Checkpoint Loader (LoraManager)", "ckpt_name");

    const registered = await register();

    // Loader 2's widget is "ckpt_name_1" on the subgraph node, which a send of
    // "ckpt_name" cannot address, so its own entry is the only way to reach it.
    expect(registered.map((node) => node.node_id).sort()).toEqual([10, 2].sort());
  });

  it("appends sent text to the targeted instance's promoted prompt", () => {
    const { nodes, shown } = build("Prompt (LoraManager)", "text");

    update({ action: "inject_text", value: "new", mode: "append" });

    expect(shown[1].value).toBe("old new");
    expect(nodes[1].widgets[0].value).toBe("old new");
    expect(shown[0].value).toBe("old");
  });

  it("sets a promoted checkpoint on the targeted instance", () => {
    const { nodes, shown } = build("Checkpoint Loader (LoraManager)", "ckpt_name");

    update({ widget_name: "ckpt_name", value: "new.safetensors" });

    expect(shown[1].value).toBe("new.safetensors");
    expect(nodes[1].widgets[0].value).toBe("new.safetensors");
    expect(shown[0].value).toBe("old");
  });
});
