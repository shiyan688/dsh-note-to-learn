import assert from 'node:assert/strict'
import test from 'node:test'
import {
  DIAGRAM_EXAMPLE, FIGURE_JSON_LIMIT, PLOT_EXAMPLE, STORY_PLOT_EXAMPLE,
  noteFigureMarkdown, readNoteFigure,
} from '../lib/note-figures.js'

const read = value => readNoteFigure(JSON.stringify(value))
const fenceJson = markdown => markdown.split('\n')[1]

test('existing flow, diagram, bar, and simple plot inputs remain valid', () => {
  for (const example of [DIAGRAM_EXAMPLE, PLOT_EXAMPLE]) {
    const result = read(example)
    assert.ok(result.figure, result.error)
    assert.equal(result.figure.type, example.type)
  }
  const flow = read({
    type: 'flow', title: 'Two draws',
    steps: [
      { label: 'Draw', visual: { groups: [{ from: ['Deck'], to: 'A' }] } },
      { label: 'Again', explanation: 'The first card returns.' },
    ],
  })
  assert.ok(flow.figure)
  const bar = read({
    type: 'bar', title: 'Compare', labels: ['AA', 'AB'], unit: '%', max: 100,
    scenarios: [{ label: 'Independent', values: [25, 25] }],
  })
  assert.ok(bar.figure)
  assert.equal(bar.figure.max, 100)
})

test('legacy plot keeps its original shape and sorts line points', () => {
  const { figure, error } = read(PLOT_EXAMPLE)
  assert.equal(error, undefined)
  assert.equal(figure.mode, 'line')
  assert.equal('panels' in figure, false)
  assert.deepEqual(figure.series[0].points[1], [1, 38, 31, 45])
  const reversed = { ...PLOT_EXAMPLE, series: [{ label: 'A', points: [[2, 1], [0, 3], [1, 2]] }] }
  assert.deepEqual(read(reversed).figure.series[0].points, [[0, 3], [1, 2], [2, 1]])
})

test('narrative plot normalizes panels, stats, marks and annotations', () => {
  const result = read(STORY_PLOT_EXAMPLE)
  assert.equal(result.error, undefined)
  assert.equal(result.figure.panels.length, 2)
  assert.equal(result.figure.kicker, '多面板叙事图')
  assert.deepEqual(result.figure.panels[0].stats[0], { symbol: '峰值', value: '0.80' })
  assert.deepEqual(result.figure.panels[0].marks, undefined)
  assert.equal(result.figure.panels[0].annotations[0].tone, 'orange')
  assert.equal(result.figure.panels[1].series[0].fill, 0.24)
  assert.equal(result.figure.panels[1].marks[0].kind, 'arrow')
  assert.equal(result.figure.x.ticks.length, 5)
  assert.equal(result.figure.y.show, false)
  assert.deepEqual(readNoteFigure(fenceJson(noteFigureMarkdown(result.figure))).figure, result.figure)
})

test('panel plots accept explicit shared mode, marks, tones, fills, markers and optional axes', () => {
  const result = read({
    type: 'plot', mode: 'scatter', title: 'Scatter panels',
    x: { label: 'x', min: 0, max: 10, ticks: [0, 5, 10], grid: true },
    y: { label: 'y', unit: '%', show: false },
    panels: [{
      title: 'A', badge: '01', stats: [{ value: '0.5', tone: 'teal' }],
      series: [{ label: 'dots', tone: 'violet', marker: 'triangle', markerSize: 8, points: [[1, 2], [3, 4, 3, 5]] }],
      marks: [
        { kind: 'vline', value: 3, tone: 'blue', opacity: 0.3, label: 'x=3' },
        { kind: 'band', axis: 'y', from: 1, to: 2, tone: 'teal' },
        { kind: 'arrow', from: [1, 1], to: [3, 3], label: 'up', tone: 'orange' },
      ],
      annotations: [{ text: 'note', at: [6, 6], to: [3, 4], align: 'end' }],
    }, {
      title: 'B',
      series: [{ label: 'dots', tone: 'violet', marker: 'triangle', points: [[2, 3], [4, 5]] }],
    }],
  })
  assert.equal(result.error, undefined)
  assert.equal(result.figure.x.grid, true)
  assert.equal(result.figure.panels[0].series[0].markerSize, 8)
  assert.equal(result.figure.panels[0].marks[1].axis, 'y')
  assert.equal(result.figure.panels[0].annotations[0].align, 'end')
})

test('diagram nodes and edges accept the editorial tone and stroke vocabulary', () => {
  const result = read(DIAGRAM_EXAMPLE)
  assert.equal(result.figure.nodes.find(node => node.id === 'publish').tone, 'primary')
  assert.equal(result.figure.edges.at(-1).style, 'dashed')
  const dotted = read({
    type: 'diagram', title: 'Loop',
    nodes: [{ id: 'a', label: 'A', tone: 'plain' }, { id: 'b', label: 'B' }],
    edges: [{ from: 'a', to: 'b', style: 'dotted' }, { from: 'b', to: 'a', feedback: true, style: 'dotted' }],
  })
  assert.equal(dotted.error, undefined)
  assert.equal(dotted.figure.edges[0].style, 'dotted')
})

test('rejects invalid narrative plot inputs with a useful error instead of throwing', () => {
  const cases = [
    ['malformed json text', () => readNoteFigure('{')],
    ['unknown type', () => read({ ...PLOT_EXAMPLE, type: 'heatmap' })],
    ['one panel', () => read({ ...STORY_PLOT_EXAMPLE, panels: [STORY_PLOT_EXAMPLE.panels[0]] })],
    ['series and panels together', () => read({ ...STORY_PLOT_EXAMPLE, series: PLOT_EXAMPLE.series })],
    ['unknown tone', () => read({ ...PLOT_EXAMPLE, series: [{ label: 'a', points: [[0, 1]], tone: 'rainbow' }] })],
    ['fill above one', () => read({ ...PLOT_EXAMPLE, series: [{ label: 'a', points: [[0, 1]], fill: 1.2 }] })],
    ['invalid marker', () => read({ ...PLOT_EXAMPLE, series: [{ label: 'a', points: [[0, 1]], marker: 'star' }] })],
    ['duplicate labels', () => read({ ...PLOT_EXAMPLE, series: [{ label: 'a', points: [[0, 1]] }, { label: 'a', points: [[1, 2]] }] })],
    ['low above y', () => read({ ...PLOT_EXAMPLE, series: [{ label: 'a', points: [[0, 2, 3, 4]] }] })],
    ['non-increasing ticks', () => read({ ...PLOT_EXAMPLE, x: { label: 'x', ticks: [0, 2, 1] } })],
    ['tick outside domain', () => read({ ...PLOT_EXAMPLE, x: { label: 'x', min: 0, max: 1, ticks: [0, 0.5, 2] } })],
    ['invalid arrow', () => read({ ...STORY_PLOT_EXAMPLE, panels: STORY_PLOT_EXAMPLE.panels.map((panel, index) => index ? { ...panel, marks: [{ kind: 'arrow', from: [0, 0], to: [0, 0] }] } : panel) })],
    ['invalid band', () => read({ ...STORY_PLOT_EXAMPLE, panels: STORY_PLOT_EXAMPLE.panels.map((panel, index) => index ? { ...panel, marks: [{ kind: 'band', axis: 'x', from: 2, to: 1 }] } : panel) })],
    ['invalid node tone', () => read({ ...DIAGRAM_EXAMPLE, nodes: [{ ...DIAGRAM_EXAMPLE.nodes[0], tone: 'glow' }, DIAGRAM_EXAMPLE.nodes[1]] })],
    ['invalid edge style', () => read({ ...DIAGRAM_EXAMPLE, edges: [{ ...DIAGRAM_EXAMPLE.edges[0], style: 'wavy' }] })],
    ['too many series', () => read({ ...PLOT_EXAMPLE, series: Array.from({ length: 7 }, (_, index) => ({ label: 's' + index, points: [[0, index]] })) })],
    ['too many points', () => read({ ...PLOT_EXAMPLE, series: [{ label: 'a', points: Array.from({ length: 321 }, (_, index) => [index, index]) }] })],
    ['oversize json', () => readNoteFigure('x'.repeat(FIGURE_JSON_LIMIT + 1))],
  ]
  for (const [name, run] of cases) {
    const result = run()
    assert.equal(result.figure, undefined, name + ' should be rejected')
    assert.equal(typeof result.error, 'string', name + ' should return an error message')
    assert.ok(result.error.length > 5)
  }
})

test('round trip is stable for a normalized figure', () => {
  const first = read(STORY_PLOT_EXAMPLE).figure
  const second = readNoteFigure(JSON.stringify(first)).figure
  assert.deepEqual(second, first)
  assert.equal(noteFigureMarkdown(first).startsWith('```note-figure\n'), true)
  assert.equal(noteFigureMarkdown(first).endsWith('\n```'), true)
})
