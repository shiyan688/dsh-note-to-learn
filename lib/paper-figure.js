import { getLanguage, t } from './i18n.js'
import { NOTE_FIGURE_FENCE, OUTCOMES, RULE_LABELS, TWO_CARD_RULES, twoCard } from './note-components.js'
import { DIAGRAM_EXAMPLE, PLOT_EXAMPLE, noteFigureMarkdown, readNoteFigure } from './note-figures.js'
import { mountDiagram } from './paper-diagram.js'
import { mountFlowSteps } from './paper-flow-figure.js'
import { mountPlot } from './paper-plot.js'

function create(doc, tag, className, label) {
  const node = doc.createElement(tag)
  if (className) node.className = className
  if (label !== undefined) node.textContent = label
  return node
}

function controls(doc, options, label, select) {
  const group = create(doc, 'div', 'nl-figure-controls')
  group.setAttribute('role', 'group')
  group.setAttribute('aria-label', label)
  const buttons = options.map((option, index) => {
    const button = create(doc, 'button', 'nl-paper-button nl-figure-control', option.label)
    button.type = 'button'
    const item = create(doc, 'span', 'nl-figure-option')
    item.append(button)
    group.append(item)
    button.addEventListener('click', () => choose(index))
    return button
  })
  function choose(index) {
    buttons.forEach((button, position) => button.setAttribute('aria-pressed', String(position === index)))
    select(options[index])
  }
  choose(0)
  return group
}

function barFigure(root, figure) {
  const doc = root.ownerDocument
  const graph = create(doc, 'div', 'nl-card-graph nl-figure-graph')
  const format = value => String(value) + (figure.unit === '%' ? '%' : figure.unit ? ' ' + figure.unit : '')
  const scale = create(doc, 'p', 'nl-figure-scale', t('共同刻度 0–{0}', format(figure.max)))
  const detail = create(doc, 'p', 'nl-figure-detail')
  detail.setAttribute('aria-live', 'polite')
  const bars = figure.labels.map(label => {
    const row = create(doc, 'div', 'nl-figure-row')
    const track = create(doc, 'span', 'nl-card-track')
    track.setAttribute('aria-hidden', 'true')
    const fill = create(doc, 'span', 'nl-card-fill')
    track.append(fill)
    const amount = create(doc, 'span', 'nl-figure-value')
    row.append(create(doc, 'span', '', label), track, amount)
    graph.append(row)
    return { fill, amount }
  })
  const choices = controls(doc, figure.scenarios, t('比较条件'), scenario => {
    bars.forEach(({ fill, amount }, index) => {
      const value = scenario.values[index]
      fill.style.width = (value / figure.max * 100) + '%'
      amount.textContent = format(value)
    })
    detail.textContent = scenario.explanation
    detail.hidden = !scenario.explanation
  })
  root.append(choices, scale, graph, detail)
}

export function mountNoteFigures(preview) {
  const doc = preview.ownerDocument
  const renderers = { flow: mountFlowSteps, bar: barFigure, diagram: mountDiagram, plot: mountPlot }
  for (const code of preview.querySelectorAll('pre > code.language-' + NOTE_FIGURE_FENCE)) {
    // Markdown adds a line break just before the closing fence.
    const { figure, error } = readNoteFigure(code.textContent.replace(/\n$/, ''))
    if (!figure) {
      const warning = create(doc, 'p', 'nl-figure-error', t('图示数据有误，请在 Markdown 源码中修正。'))
      warning.dataset.detail = error
      code.parentElement.before(warning)
      continue
    }
    const root = create(doc, 'figure', 'nl-note-figure')
    root.dataset.figure = figure.type
    root.setAttribute('aria-label', [figure.kicker, figure.title, figure.subtitle].filter(Boolean).join(' '))
    const head = create(doc, 'header', 'nl-figure-head')
    if (figure.kicker) head.append(create(doc, 'p', 'nl-figure-kicker', figure.kicker))
    head.append(create(doc, 'h3', '', figure.title))
    if (figure.subtitle) head.append(create(doc, 'p', 'nl-figure-subtitle', figure.subtitle))
    root.append(head)
    renderers[figure.type](root, figure)
    if (figure.caption) {
      const caption = create(doc, 'figcaption', 'nl-figure-caption')
      caption.append(create(doc, 'span', 'nl-figure-caption-mark', getLanguage() === 'en' ? 'NOTE' : '图注'), doc.createTextNode(figure.caption))
      root.append(caption)
    }
    code.parentElement.replaceWith(root)
  }
}

export function sampleFigureMarkdown(type) {
  if (type === 'diagram') {
    if (getLanguage() === 'en') return noteFigureMarkdown(DIAGRAM_EXAMPLE)
    const labels = ['起草', '核对证据', '保存结果', '修正内容']
    return noteFigureMarkdown({ ...DIAGRAM_EXAMPLE, title: '核对后保存结果',
      nodes: DIAGRAM_EXAMPLE.nodes.map((node, index) => ({ ...node, label: labels[index] })),
      edges: DIAGRAM_EXAMPLE.edges.map(edge => ({ ...edge,
        ...(edge.label ? { label: edge.to === 'publish' ? '通过' : '需修改' } : {}),
      })),
    })
  }
  if (type === 'plot') {
    if (getLanguage() === 'en') return noteFigureMarkdown(PLOT_EXAMPLE)
    return noteFigureMarkdown({ ...PLOT_EXAMPLE, title: '响应随时间变化', caption: '教学示意数据。',
      x: { label: '时间', unit: 's' }, y: { label: '响应', unit: '%' },
      series: PLOT_EXAMPLE.series.map((series, index) => ({ ...series, label: index === 0 ? '条件 A' : '条件 B' })),
    })
  }
  const figure = type === 'flow' ? {
    type, title: t('两次抽样的过程'),
    steps: [
      { label: t('第一次抽取'), explanation: t('等概率抽到 A 或 B。'),
        visual: { groups: ['A','B'].map(card => ({ from: ['{A, B}'], to: card + ' · ½' })) } },
      { label: t('应用抽样规则'), explanation: t('有放回时，第二次仍然可以抽到同一张卡片。'),
        visual: { groups: ['A','B'].map(card => ({ from: [card], to: '{A, B}' })) } },
      { label: t('第二次抽取'), explanation: t('用乘法法则计算两次抽取结果的联合概率。'),
        visual: { groups: ['AA','AB','BA','BB'].map(pair => ({ from: [...pair], to: pair + ' · ¼' })) } },
    ],
  } : {
    type, title: t('四种结果的概率'), labels: OUTCOMES, unit: '%', max: 100,
    scenarios: TWO_CARD_RULES.map(rule => {
      const { probabilities } = twoCard({ rule })
      return {
        label: t(RULE_LABELS[rule]),
        values: OUTCOMES.map(outcome => probabilities[outcome] * 100),
        explanation: rule === 'independent'
          ? t('每种结果都是 25%。AA 和 BB 合计占一半。')
          : t('只有 AB 和 BA，概率各为 50%。'),
      }
    }),
  }
  const fields = Object.entries(figure).map(([key, value]) => '  ' + JSON.stringify(key) + ': ' + JSON.stringify(value))
  return ['```' + NOTE_FIGURE_FENCE, '{', fields.join(',\n'), '}', '```'].join('\n')
}
