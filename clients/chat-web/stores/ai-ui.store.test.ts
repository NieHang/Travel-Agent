import { createAIUIStore } from './ai-ui.store'
import type { Message, TripStreamEvent, TripView } from '@autix/contracts'
import { makeTripView } from '@/test/fixtures'

const phases = (store: ReturnType<typeof createAIUIStore>) => store.getState().steps.map((s) => s.phase)
const played = (store: ReturnType<typeof createAIUIStore>) => {
  const { draft } = store.getState()
  return draft.status === 'none' ? null : draft.played
}

/** The trip a draft event carries with its first `count` days written. */
const drafting = (count: number): TripView =>
  makeTripView({
    tip: count ? '避开周末午后的人潮。' : null,
    days: Array.from({ length: count }, (_, i) => ({
      title: `第 ${i + 1} 天 | 市区漫步`, heading: '市区漫步', pace: null, stops: [], stay: null,
    })),
  })

const message: Message = {
  id: 'a1', conversationId: 'c1', role: 'ASSISTANT', content: '你好', status: 'complete',
  metadata: { components: [], revision: 2 }, createdAt: new Date(0).toISOString(),
}

it('按事件累积文本、阶段与最终组件，并忽略其他请求的事件', () => {
  const store = createAIUIStore()
  store.getState().begin('r1', 'c1')
  expect(phases(store)).toEqual(['understanding'])
  const events: TripStreamEvent[] = [
    { type: 'status', phase: 'searching' },
    { type: 'status', phase: 'writing' },
    { type: 'text', delta: '你' },
    { type: 'text', delta: '好' },
  ]
  for (const e of events) store.getState().receive('r1', e)
  store.getState().receive('other', { type: 'text', delta: '错' })
  expect(store.getState().text).toBe('你好')
  expect(phases(store)).toEqual(['understanding', 'searching', 'writing'])
  store.getState().receive('r1', { type: 'done', message, components: [{ type: 'buttons', buttons: [{ command: 'edit', label: '修改需求' }] }], trip: null })
  expect(store.getState()).toMatchObject({ terminal: true, outcome: 'completed', revision: 2, trip: null })
  expect(store.getState().components).toHaveLength(1)
  store.getState().receive('r1', { type: 'text', delta: '晚到' })
  expect(store.getState().text).toBe('你好')
})

it('开始搜索时丢弃此前流出的旁白', () => {
  const store = createAIUIStore()
  store.getState().begin('r1', 'c1')
  store.getState().receive('r1', { type: 'text', delta: '我先查一下。' })
  store.getState().receive('r1', { type: 'status', phase: 'searching' })
  store.getState().receive('r1', { type: 'text', delta: '## 草稿' })
  expect(store.getState().text).toBe('## 草稿')
})

it('错误和取消终止请求', () => {
  const store = createAIUIStore()
  store.getState().begin('r1', 'c1')
  store.getState().receive('r1', { type: 'error', code: 'MODEL_FAILED' })
  expect(store.getState()).toMatchObject({ terminal: true, outcome: 'failed' })
  store.getState().begin('r2', 'c1')
  store.getState().cancel('r2')
  expect(store.getState()).toMatchObject({ terminal: true, outcome: 'cancelled' })
  expect(phases(store)).toEqual(['understanding'])
})

it('只有 status 推进阶段，重复的阶段只记一次，并记录到达时间', () => {
  const store = createAIUIStore()
  store.getState().begin('r1', 'c1')
  for (const phase of ['searching', 'searching', 'writing', 'organizing'] as const) {
    store.getState().receive('r1', { type: 'status', phase })
  }
  store.getState().receive('r1', { type: 'draft', trip: drafting(1) })
  expect(phases(store)).toEqual(['understanding', 'searching', 'writing', 'organizing'])
  expect(store.getState().steps.every((s) => !Number.isNaN(Date.parse(s.at)))).toBe(true)
})

describe('行程草稿', () => {
  it('每个 draft 替换上一个；开始搜索只清掉旁白，草稿等服务端发来新的', () => {
    const store = createAIUIStore()
    store.getState().begin('r1', 'c1')
    expect(store.getState().draft).toEqual({ status: 'none' })
    store.getState().receive('r1', { type: 'draft', trip: drafting(0) })
    store.getState().receive('r1', { type: 'draft', trip: drafting(1) })
    expect(store.getState().draft).toEqual({ status: 'writing', trip: drafting(1), played: new Set() })
    store.getState().receive('r1', { type: 'text', delta: '我先查一下。' })
    store.getState().receive('r1', { type: 'status', phase: 'searching' })
    expect(store.getState().text).toBe('')
    expect(store.getState().draft).toEqual({ status: 'writing', trip: drafting(1), played: new Set() })
  })

  it('记下已入场的部分；新草稿少了的天和随第一天到来的提示会再次入场', () => {
    const store = createAIUIStore()
    store.getState().begin('r1', 'c1')
    store.getState().receive('r1', { type: 'draft', trip: drafting(2) })
    for (const part of ['brief', 0, 1, 1] as const) store.getState().markPlayed(part)
    expect(played(store)).toEqual(new Set(['brief', 0, 1]))
    store.getState().receive('r1', { type: 'draft', trip: drafting(1) })
    expect(played(store)).toEqual(new Set(['brief', 0]))
    store.getState().receive('r1', { type: 'draft', trip: drafting(0) })
    expect(played(store)).toEqual(new Set())
  })

  it('完成后保留入场记录，仍可记下之后选中的天', () => {
    const store = createAIUIStore()
    store.getState().begin('r1', 'c1')
    store.getState().receive('r1', { type: 'draft', trip: drafting(1) })
    store.getState().markPlayed(0)
    store.getState().receive('r1', { type: 'done', message, components: [], trip: drafting(2) })
    expect(store.getState().draft).toEqual({ status: 'written', played: new Set([0]) })
    store.getState().markPlayed(1)
    expect(store.getState().draft).toEqual({ status: 'written', played: new Set([0, 1]) })
  })

  it('没有草稿的回复完成后不记入场，标记也不生效', () => {
    const store = createAIUIStore()
    store.getState().begin('r1', 'c1')
    store.getState().receive('r1', { type: 'done', message, components: [], trip: drafting(1) })
    store.getState().markPlayed(0)
    expect(store.getState().draft).toEqual({ status: 'none' })
  })

  it('失败、停止、下一轮和重置都丢掉草稿', () => {
    const store = createAIUIStore()
    const drafted = (id: string) => {
      store.getState().begin(id, 'c1')
      store.getState().receive(id, { type: 'draft', trip: drafting(1) })
      expect(store.getState().draft.status).toBe('writing')
    }
    drafted('r1')
    store.getState().receive('r1', { type: 'error', code: 'MODEL_FAILED' })
    expect(store.getState().draft).toEqual({ status: 'none' })
    drafted('r2')
    store.getState().cancel('r2')
    expect(store.getState().draft).toEqual({ status: 'none' })
    drafted('r3')
    store.getState().begin('r4', 'c1')
    expect(store.getState().draft).toEqual({ status: 'none' })
    drafted('r5')
    store.getState().reset()
    expect(store.getState().draft).toEqual({ status: 'none' })
  })
})
