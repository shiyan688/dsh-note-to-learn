import test from 'node:test'
import assert from 'node:assert/strict'
import { latestReadingAnswer, readingChat, readingDestination, storeReadingAnswer } from '../lib/reading-answer.js'

const text = value => [{kind:'text', text:value}]
test('focus follows the live DSH 0.4 answer and writes back only the settled text to its quoted block', () => {
  const user = { seq: 3, time: 700, content: [{ type: 'text', text: 'Note page ID: p\nNote block ID: b' }] }
  const live = { status: 'running', turn: 2, step: 1, blocks: [{ kind:'reasoning', text:'private' }, ...text('draft')] }
  const source = {}
  const nodes = new Map([
    ['question', { kind: 'user', data: user }],
    ['answer', { kind: 'assistant-step', anchorSeq: 4, data: live }],
    ['hidden', { kind: 'user', visibility: 'hidden', data: {seq: 7} }],
    ['tool', { kind: 'tool', data: { text: 'internal' } }],
  ])
  nodes.source = key => key === 'answer' ? source : undefined
  const view = { order: [...nodes.keys()], nodes }
  const chat = readingChat(view)
  assert.equal(chat.source, source)
  assert.equal(latestReadingAnswer(chat, 3), undefined)
  assert.deepEqual(latestReadingAnswer(chat, 1), {question:3, text:'draft', key:'2/1', complete:false})
  const surface = { querySelector: () => ({ dataset: { ntlPage:'p' } }) }
  assert.deepEqual(readingDestination(surface, chat.nodes[0]), {pageId:'p',blockId:'b'})
  const finalNode = { kind:'assistant', turn:2, step:1, messageId:'m', seq:5, blocks:text('final') }
  nodes.get('answer').data = { status:'settled', finalNode }
  assert.deepEqual(latestReadingAnswer(readingChat(view), 1), {question:3, text:'final', key:'m', complete:true})
  nodes.get('answer').data = { status:'interrupted', finalNode: {...finalNode, interrupted:true} }
  assert.equal(latestReadingAnswer(readingChat(view), 1).complete, false)
  nodes.set('next', { kind:'steering', data:{seq:6} })
  view.order.push('next')
  assert.equal(latestReadingAnswer(readingChat(view), 1), undefined)
  const old = { nodes:[{kind:'user', ...user}, finalNode] }
  assert.equal(readingChat({legacy:old}), old)
  assert.equal(readingChat(undefined), undefined)
})

test('focus ignores a stream started before the latest question and never reads beyond that question', () => {
  const nodes = new Map([
    ['question', {kind:'user', data:{seq:6}}],
    ['previous', {kind:'assistant-step',anchorSeq:5,data:{status:'running',blocks:text('older')}}],
  ])
  const view = { order:['missing', ...nodes.keys()], nodes }
  assert.equal(latestReadingAnswer(readingChat(view), 1), undefined)
})

test('focus shows only the answer to a question sent after entry, through streaming and settlement', () => {
  const nodes = [{kind:'user',seq:1}, {kind:'assistant',turn:1,step:0,seq:2,blocks:text('old')}]
  assert.equal(latestReadingAnswer({nodes},1),undefined)
  nodes.push({kind:'user',seq:3})
  assert.equal(latestReadingAnswer({nodes,partial:{turn:1,step:0,blocks:text('old stream')}},1),undefined)
  const draft = latestReadingAnswer({nodes,partial:{turn:2,step:0,blocks:[{kind:'reasoning',text:'private'},...text('new')]}},1)
  assert.deepEqual([draft.text,draft.complete,draft.question],['new',false,3])
  nodes.push({kind:'assistant',turn:2,step:0,seq:4,blocks:text('final')})
  assert.equal(latestReadingAnswer({nodes},1).text,'final')
  nodes.push({kind:'user',seq:5})
  assert.equal(latestReadingAnswer({nodes},1),undefined)
})

test('PDF writeback preserves the file page, reuses the companion note and is safe to retry', () => {
  const target = {pdf:{title:'Paper.pdf',path:'C:/papers/Paper.pdf',page:7,origin:'pdf'}}
  const empty = {notebooks:[],sections:[],pages:[]}
  const one = storeReadingAnswer(empty,target,'One','s/1')
  const two = storeReadingAnswer(one,{pdf:{...target.pdf,page:9}},'Two','s/2')
  assert.equal(two.pages.length,1)
  assert.deepEqual(two.pages[0].blocks.map(b=>b.source.page),[7,9])
  assert.equal(storeReadingAnswer(two,target,'Two','s/2'),two)
  assert.equal(empty.pages.length,0)
})

test('a citation added before focus uses its submitted source even after scrolling or changing UI language', () => {
  const question = text => ({ content: [{ type: 'text', text }] })
  const pdf = {
    querySelector: selector => selector === '[data-textpreview-path]' ? { getAttribute: () => 'work/Paper.pdf' } : null,
    getBoundingClientRect: () => ({ top: 0 }), querySelectorAll: () => [],
  }
  for (const header of ['来源：Paper.pdf，第 2–3 页', 'Source: Paper.pdf, p. 2–3']) {
    assert.deepEqual(readingDestination(pdf, question('> ' + header + '\n\nExcerpt')).pdf,
      { origin: 'pdf', title: 'Paper.pdf', path: 'work/Paper.pdf', page: 2, endPage: 3 })
  }
  assert.equal(readingDestination(pdf, question('Source: Different.pdf, p. 2')).pdf.page, 1)
  const note = { querySelector: () => ({ dataset: { ntlPage: 'here' } }) }
  assert.deepEqual(readingDestination(note, question('> 笔记页 ID：here\n> 内容块 ID：target-1\n')), { pageId: 'here', blockId: 'target-1' })
  assert.equal(readingDestination(note, question('Note page ID: other\nNote block ID: other-1')).blockId, undefined)
})

test('writeback inserts after the selected flow block while keeping subsequent blocks readable', () => {
  const block = (id,y) => ({id,x:38,y,width:744,height:70,kind:'text',placement:'flow',markdown:id})
  const input = {notebooks:[{id:'n'}],sections:[{id:'s',notebookId:'n'}],pages:[{id:'p',sectionId:'s',width:820,height:1120,blocks:[block('one',38),block('two',132)],strokes:[]}]}
  const dest = {pageId:'p',blockId:'one'}
  const result = storeReadingAnswer(input,dest,'Explanation','s/1')
  const blocks = result.pages[0].blocks
  assert.deepEqual(blocks.map(b=>b.markdown),['one','Explanation','two'])
  assert.ok(blocks[2].y >= blocks[1].y + blocks[1].height + 24)
  assert.equal(input.pages[0].blocks[1].y,132)
})
