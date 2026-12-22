/**
 * Several LoRA Manager nodes promoted onto one subgraph node: the host inputs
 * get unique names ("text", "text_1"), and every host editor has to be built
 * under, and act on, its own instance.
 */
import { beforeAll, describe, expect, it, vi } from 'vitest'
// @ts-ignore
import { app } from '../../../scripts/app.js'
// @ts-ignore
import { installPromotedHosts } from '../../../web/comfyui/subgraph_host_promotion.js'
// @ts-ignore
import { createInteriorNode, createSubgraphHost } from '../../../tests/frontend/utils/fakeSubgraph.js'

vi.mock('../../src/components/AutocompleteTextWidget.vue', () => ({
  default: { render: () => null }
}))
vi.mock('../../src/components/LoraPoolWidget.vue', () => ({
  default: { render: () => null }
}))
vi.mock('../../src/components/LoraRandomizerWidget.vue', () => ({
  default: { render: () => null }
}))
vi.mock('../../src/components/LoraCyclerWidget.vue', () => ({
  default: { render: () => null }
}))

let factories: any

beforeAll(async () => {
  const extensions: any[] = []
  app.registerExtension = (extension: any) => extensions.push(extension)
  app.graphToPrompt = async () => ({ workflow: { nodes: [] } })
  await import('../../src/main')
  factories = extensions
    .find((extension) => extension.name === 'LoraManager.VueWidgets')
    .getCustomWidgets()
})

function loader(id: number) {
  const node: any = createInteriorNode(id)
  factories.AUTOCOMPLETE_TEXT_LORAS(node)
  const list = node.addDOMWidget('loras', 'custom', document.createElement('div'), {
    getValue: () => [],
    setValue: () => {}
  })
  node.lorasWidget = list
  return node
}

describe('Vue widgets of several nodes promoted onto one subgraph node', () => {
  it('builds a text editor for every promoted text input', () => {
    const loaders = [loader(1), loader(2)]
    const { host, rootGraph } = createSubgraphHost(10, loaders)
    app.graph = rootGraph
    installPromotedHosts(host)

    const first = host.promote(loaders[0], 'text', 'one')
    const second = host.promote(loaders[1], 'text', 'two')

    expect(second.name).toBe('text_1')
    expect(second.element).toBeInstanceOf(HTMLElement)
    expect(second.element).not.toBe(first.element)

    second.callback('typed')
    expect(host.inputs[1].projection.value).toBe('typed')
    expect(host.inputs[0].projection.value).toBe('one')
  })

  it('merges text typed for the second loader into the second list', () => {
    const loaders = [loader(1), loader(2)]
    const { host, rootGraph } = createSubgraphHost(10, loaders)
    app.graph = rootGraph
    installPromotedHosts(host)

    const lists = loaders.map((node) => {
      const projected = host.promote(node, 'loras', [])
      return projected
    })
    host.promote(loaders[0], 'text', '')
    const secondText = host.promote(loaders[1], 'text', '')

    secondText.callback('<lora:typed:0.7>')

    expect((lists[1].value ?? []).map((lora: any) => lora.name)).toEqual(['typed'])
    expect(lists[0].value ?? []).toEqual([])
  })

  for (const [factory, widgetName] of [
    ['LORA_POOL_CONFIG', 'pool_config'],
    ['RANDOMIZER_CONFIG', 'randomizer_config'],
    ['CYCLER_CONFIG', 'cycler_config']
  ]) {
    it(`builds a ${widgetName} editor for every promoted input`, () => {
      const nodes = [1, 2].map((id) => {
        const node: any = createInteriorNode(id)
        factories[factory](node)
        return node
      })
      const { host, rootGraph } = createSubgraphHost(10, nodes)
      app.graph = rootGraph
      installPromotedHosts(host)

      const first = host.promote(nodes[0], widgetName, { tag: 1 })
      const second = host.promote(nodes[1], widgetName, { tag: 2 })

      expect(second.name).toBe(`${widgetName}_1`)
      expect(second.element).toBeInstanceOf(HTMLElement)
      second.value = { tag: 3 }
      expect(host.inputs[1].projection.value).toEqual({ tag: 3 })
      expect(first.value).toEqual({ tag: 1 })
    })
  }

  it('rolls the second randomizer into the second list', () => {
    const nodes = [1, 2].map((id) => {
      const node: any = createInteriorNode(id, 'Lora Randomizer (LoraManager)')
      factories.RANDOMIZER_CONFIG(node)
      node.addDOMWidget('loras', 'custom', document.createElement('div'), {
        getValue: () => [],
        setValue: () => {}
      })
      return node
    })
    const { host, rootGraph } = createSubgraphHost(10, nodes)
    app.graph = rootGraph
    installPromotedHosts(host)

    const lists = nodes.map((node) => host.promote(node, 'loras', []))
    host.promote(nodes[0], 'randomizer_config', {})
    const second = host.promote(nodes[1], 'randomizer_config', {})

    second.onRoll([{ name: 'rolled' }])

    expect(lists[1].value).toEqual([{ name: 'rolled' }])
    expect(lists[0].value).toEqual([])
  })
})
