/**
 * A two-level graph double: interior nodes inside a subgraph and the subgraph
 * node whose inputs promote their widgets. Mirrors the parts of the frontend
 * the promotion code relies on, including the unique input names ("loras",
 * "loras_1") and the unique-name pass of `addDOMWidget` ("loras#1").
 */

function domWidget(node, name, type, element, options) {
  return {
    name,
    type,
    element,
    options,
    node,
    onRemove() {},
    get value() {
      return options.getValue();
    },
    set value(next) {
      options.setValue(next);
      this.callback?.(options.getValue());
    },
  };
}

export function createInteriorNode(id, comfyClass = "Lora Loader (LoraManager)") {
  return {
    id,
    comfyClass,
    title: `Loader ${id}`,
    mode: 0,
    inputs: [],
    widgets: [],
    isSubgraphNode: () => false,
    addDOMWidget(name, type, element, options) {
      const widget = domWidget(this, name, type, element, options);
      this.widgets.push(widget);
      return widget;
    },
    addWidget(type, name, value) {
      const widget = { type, name, value, node: this };
      this.widgets.push(widget);
      return widget;
    },
    getWidgetFromSlot(slot) {
      return this.widgets.find((widget) => widget.name === slot.name);
    },
    setDirtyCanvas() {},
  };
}

export function createSubgraphHost(id, interiorNodes) {
  const links = new Map();
  const rootGraph = { _nodes: [], setDirtyCanvas() {}, trigger() {} };
  const subgraph = {
    id: "sub",
    trigger() {},
    setDirtyCanvas() {},
    _nodes: interiorNodes,
    links: new Map(),
    inputNode: { id: -10 },
    rootGraph,
    getLink: (linkId) => links.get(linkId),
    getNodeById: (nodeId) => interiorNodes.find((node) => node.id === nodeId) ?? null,
  };
  for (const node of interiorNodes) node.graph = subgraph;

  class FakeSubgraphNode {
    constructor() {
      this.id = id;
      this.title = "Subgraph";
      this.graph = rootGraph;
      this.subgraph = subgraph;
      this.inputs = [];
      this._extraWidgets = [];
    }

    isSubgraphNode() {
      return true;
    }

    createPromotedHostWidget() {
      return undefined;
    }

    _projectPromotedWidget(input) {
      input.projection ??= {
        name: input.name,
        value: input.initialValue,
      };
      return input.projection;
    }

    get widgets() {
      return [
        ...this.inputs.map((input) => input._widget ?? input.projection).filter(Boolean),
        ...this._extraWidgets,
      ];
    }

    addDOMWidget(name, type, element, options) {
      const taken = new Set(this.widgets.map((widget) => widget.name));
      let unique = name;
      for (let i = 1; taken.has(unique); i += 1) unique = `${name}#${i}`;
      const widget = domWidget(this, unique, type, element, options);
      this._extraWidgets.push(widget);
      return widget;
    }

    setDirtyCanvas() {}
  }

  const host = new FakeSubgraphNode();
  rootGraph._nodes.push(host);
  rootGraph.getNodeById = (nodeId) => (nodeId === id ? host : null);
  rootGraph._subgraphs = new Map([["sub", subgraph]]);

  /**
   * Promote `sourceNode`'s widget to a new host input and return the widget the
   * host shows for it.
   */
  host.promote = (sourceNode, widgetName, initialValue) => {
    const taken = host.inputs.map((input) => input.name);
    let name = widgetName;
    for (let i = 1; taken.includes(name); i += 1) name = `${widgetName}_${i}`;

    const linkId = links.size + 1;
    links.set(linkId, {
      resolve: () => ({ inputNode: sourceNode, input: { name: widgetName } }),
    });
    const input = {
      name,
      label: name,
      widgetId: `graph:${id}:${name}`,
      _subgraphSlot: { name, linkIds: [linkId] },
      initialValue,
    };
    host.inputs.push(input);

    // The interior side of the promotion: a widget input fed by the subgraph.
    subgraph.links.set(linkId, {
      origin_id: -10,
      origin_slot: host.inputs.length - 1,
      target_id: sourceNode.id,
    });
    sourceNode.inputs.push({ name: widgetName, widget: { name: widgetName }, link: linkId });

    const source = sourceNode.widgets.find((widget) => widget.name === widgetName);
    const built = host.createPromotedHostWidget(input, input.widgetId, source);
    input._widget = built ?? host._projectPromotedWidget(input);
    return input._widget;
  };

  return { host, rootGraph };
}
