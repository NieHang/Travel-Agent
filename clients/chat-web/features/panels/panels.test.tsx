import { act, fireEvent, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { ResultItem, TripView } from '@autix/contracts'
import { useStore } from 'zustand'
import { Toaster } from '@/components/ui/toast'
import { createAIUIStore } from '@/stores/ai-ui.store'
import { makeMessage, makeTripView } from '@/test/fixtures'
import { renderWithProviders } from '@/test/render'
import { cityMotif } from './DayMap'
import { LiveTripPanels } from './LiveTripPanels'
import { MobileTrip } from './MobileTrip'
import { panelTabs } from './tabs'
import { PanelTabs, SaveTripButton } from './TripPanels'

type Day = TripView['days'][number]
type Stop = Day['stops'][number]

const hotel = (ref: string, name: string): ResultItem => ({
  ref, id: null, title: { original: name, translation: null }, address: null,
  price: { amount: 118, currency: 'EUR' }, rating: null, url: 'https://rollinggo.ai/h/1', image: null,
  details: [], amenities: [{ original: 'Kitchen', translation: '厨房' }], summary: null,
})
const stop = (over: Partial<Stop> & { name: string }): Stop => ({ note: null, time: null, hours: null, transit: null, image: null, ...over })

const granvia: ResultItem = {
  ...hotel('h1', 'Hotel Granvia Kyoto'),
  price: { amount: 1385, currency: 'CNY' },
  details: [{ label: '早餐', value: { original: 'Included', translation: '含早' } }],
}
const kyoto = makeTripView({
  destination: '京都',
  coverImage: '/places/kyoto.webp',
  departureDate: '2026-11-22',
  returnDate: '2026-11-26',
  travelers: 1,
  tip: '红叶季人多：清水寺、东福寺一带早出门',
  todos: [
    { kind: 'reserve', title: '二条城本丸御殿', note: '网上订指定时段门票' },
    { kind: 'on_arrival', title: '买交通 IC 卡', note: null },
  ],
  days: [
    {
      title: '第 1 天 | 京都站周边 · 东本愿寺（轻松）',
      heading: '京都站周边 · 东本愿寺',
      pace: 'light',
      stops: [
        stop({ name: '抵达京都站', time: '下午', note: '办好入住，稍作休息', transit: '步行，或坐地铁' }),
        stop({ name: '东本愿寺', time: '16:30', hours: { text: '开放 6:20–16:30', late: true }, transit: '步行回京都站' }),
        stop({ name: '京都站附近晚饭', hours: { text: '营业至 22:00', late: false } }),
      ],
      stay: granvia,
    },
    {
      title: '第 2 天 | 伏见稻荷大社 · 东福寺',
      heading: '伏见稻荷大社 · 东福寺',
      pace: 'standard',
      stops: [stop({ name: '伏见稻荷大社', time: '07:30' })],
      stay: granvia,
    },
  ],
  stayPlan: [{ nights: { from: 0, to: 3 }, stay: granvia, options: [granvia] }],
  hotels: [granvia],
})

it('保存按钮提供即将上线提示', async () => {
  const { user } = renderWithProviders(<><Toaster /><SaveTripButton /></>)
  await user.click(screen.getByRole('button', { name: '保存行程' }))
  expect(await screen.findByText('保存行程即将上线')).toBeInTheDocument()
})

describe('行程页', () => {
  it('封面显示目的地、状态和日期 · 人数 · 晚数；有 coverImage 时渲染封面照片', () => {
    const { container, rerender } = renderWithProviders(<LiveTripPanels tab="plan" data={kyoto} conversationId="c-cover" />)
    expect(screen.getByRole('heading', { name: '京都', level: 2 })).toBeInTheDocument()
    expect(screen.getByText('行程草稿')).toBeInTheDocument()
    expect(screen.getByText('11月22日 – 26日 · 1 人 · 4 晚不换酒店')).toBeInTheDocument()
    const coverSrcs = () =>
      [...container.querySelectorAll('img')]
        .filter((img) => !screen.queryByTestId('day-map')?.contains(img))
        .map((img) => decodeURIComponent(img.getAttribute('src') ?? ''))
    expect(coverSrcs()).toEqual([expect.stringContaining('/places/kyoto.webp')])

    rerender(<LiveTripPanels tab="plan" data={makeTripView({ destination: '东京', coverImage: '/places/tokyo.webp' })} conversationId="c-cover" />)
    expect(screen.getByRole('heading', { name: '东京', level: 2 })).toBeInTheDocument()
    expect(coverSrcs()).toEqual([expect.stringContaining('/places/tokyo.webp')])
  })

  it('没有 coverImage 时用纯色封面，跨月日期写出月份', () => {
    const lisbon = makeTripView({ coverImage: null, departureDate: '2026-11-30', returnDate: '2026-12-02', travelers: 2 })
    const { container } = renderWithProviders(<LiveTripPanels tab="plan" data={lisbon} conversationId="c-plain" />, { locale: 'en' })
    expect(screen.getByRole('heading', { name: '里斯本' })).toBeInTheDocument()
    expect(screen.getByText('November 30 – December 2 · 2 travelers · 2 nights')).toBeInTheDocument()
    expect(container.querySelector('img')).toBeNull()
  })

  it('按出发日期列出每天的星期和日期，切换后显示那一天', async () => {
    const { user } = renderWithProviders(<LiveTripPanels tab="plan" data={kyoto} conversationId="c-days" />)
    const days = within(screen.getByRole('radiogroup', { name: '选择哪一天' })).getAllByRole('radio')
    expect(days.map((d) => d.textContent)).toEqual(['周日22', '周一23'])
    expect(days[0]).toHaveAttribute('aria-checked', 'true')
    expect(screen.getByText('第 1 天 · 轻松')).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: '京都站周边 · 东本愿寺' })).toBeInTheDocument()
    await user.click(days[1])
    expect(screen.getByText('第 2 天 · 标准')).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: '伏见稻荷大社 · 东福寺' })).toBeInTheDocument()
    expect(screen.queryByText('东本愿寺')).toBeNull()
  })

  it('时间圈：钟点上方标出时段，文字照写，没有时间时显示序号', () => {
    renderWithProviders(<LiveTripPanels tab="plan" data={{ ...kyoto, todos: [] }} conversationId="c-time" />)
    const [timeline] = screen.getAllByRole('list')
    const circles = within(timeline).getAllByRole('listitem').map((item) => item.firstElementChild?.textContent)
    expect(circles).toEqual(['下午', '下午16:30', '3'])
  })

  it('到达时已过关门时间的开放时间用强调色并注明；交通写在卡片下方', () => {
    renderWithProviders(<LiveTripPanels tab="plan" data={kyoto} conversationId="c-hours" />)
    const late = screen.getByText('开放 6:20–16:30 · 到达时已到关门时间')
    expect(late).toHaveClass('text-accent-danger')
    const onTime = screen.getByText('营业至 22:00')
    expect(onTime).toHaveClass('text-text-secondary')
    expect(screen.getByText('步行回京都站')).toBeInTheDocument()
    expect(screen.getByText('步行，或坐地铁')).toBeInTheDocument()
  })

  it('有提示时显示提示，没有时不显示', () => {
    const { rerender } = renderWithProviders(<LiveTripPanels tab="plan" data={kyoto} conversationId="c-tip" />)
    expect(screen.getByText('红叶季人多：清水寺、东福寺一带早出门')).toBeInTheDocument()
    rerender(<LiveTripPanels tab="plan" data={{ ...kyoto, tip: null, todos: [] }} conversationId="c-tip" />)
    expect(screen.queryByText('红叶季人多：清水寺、东福寺一带早出门')).toBeNull()
    expect(screen.queryByRole('heading', { name: '出发前要办' })).toBeNull()
  })

  it('日程地图标出当天每一站的名字，知识库有配图的站带照片', () => {
    const day = { ...kyoto.days[0], stops: kyoto.days[0].stops.map((s) => (s.name === '东本愿寺' ? { ...s, image: '/places/kyoto/higashi-hongan-ji.webp' } : s)) }
    renderWithProviders(<LiveTripPanels tab="plan" data={{ ...kyoto, days: [day] }} conversationId="c-map-pins" />)
    const map = screen.getByTestId('day-map')
    for (const name of ['抵达京都站', '东本愿寺', '京都站附近晚饭']) expect(within(map).getByText(name)).toBeInTheDocument()
    const photos = [...map.querySelectorAll('img')]
    expect(photos).toHaveLength(1)
    expect(decodeURIComponent(photos[0].getAttribute('src') ?? '')).toContain('/places/kyoto/higashi-hongan-ji.webp')
    expect(within(map).getByText('东本愿寺').parentElement).toContainElement(photos[0])
  })

  it('站点照片加载失败时只留名字', () => {
    const day = { ...kyoto.days[0], stops: kyoto.days[0].stops.map((s) => ({ ...s, image: '/places/kyoto/missing.webp' })) }
    renderWithProviders(<LiveTripPanels tab="plan" data={{ ...kyoto, days: [day] }} conversationId="c-map-error" />)
    const map = screen.getByTestId('day-map')
    fireEvent.error(map.querySelectorAll('img')[1])
    expect(map.querySelectorAll('img')).toHaveLength(2)
    expect(within(map).getByText('东本愿寺').parentElement?.querySelector('img')).toBeNull()
  })

  it('住宿卡片列出酒店的全部设施', () => {
    const amenities = ['客房WIFI（免费）', '行李寄存', '24小时前台', '餐厅', '洗衣设施', '电梯'].map((original) => ({ original, translation: null }))
    const day = { ...kyoto.days[0], stay: { ...granvia, amenities } }
    renderWithProviders(<LiveTripPanels tab="plan" data={{ ...kyoto, days: [day] }} conversationId="c-amenities" />)
    const list = screen.getByRole('list', { name: '设施' })
    expect(within(list).getAllByRole('listitem').map((li) => li.textContent)).toEqual(['客房WIFI（免费）', '行李寄存', '24小时前台', '餐厅', '洗衣设施', '电梯'])
  })

  it('住宿卡片显示当晚酒店、每晚价格、入住退房日期和详情', () => {
    renderWithProviders(<LiveTripPanels tab="plan" data={kyoto} conversationId="c-stay" />)
    const stay = screen.getByRole('region', { name: '住宿' })
    expect(within(stay).getByText('Hotel Granvia Kyoto')).toBeInTheDocument()
    expect(within(stay).getByText('4 晚不换酒店')).toBeInTheDocument()
    expect(within(stay).getByText(/1,385/)).toHaveTextContent('¥1,385每晚')
    const facts = within(stay).getAllByRole('definition').map((dd) => [dd.previousElementSibling?.textContent, dd.textContent])
    expect(facts).toEqual([['入住', '11月22日'], ['退房', '11月26日'], ['早餐', '含早']])
  })
})

describe('出发前要办', () => {
  it('勾选一项后计数增加，并按对话记在本机', async () => {
    const user = userEvent.setup()
    const { unmount } = renderWithProviders(<LiveTripPanels tab="plan" data={kyoto} conversationId="c-check" />)
    const list = screen.getByRole('region', { name: '出发前要办' })
    expect(within(list).getByText('已完成 0 / 2')).toBeInTheDocument()
    const item = within(list).getByRole('button', { name: /二条城本丸御殿/ })
    expect(item).toHaveTextContent('需预约 · 网上订指定时段门票')
    expect(within(list).getByRole('button', { name: /买交通 IC 卡/ })).toHaveTextContent('到达后')
    expect(item).toHaveAttribute('aria-pressed', 'false')
    await user.click(item)
    expect(item).toHaveAttribute('aria-pressed', 'true')
    expect(within(list).getByText('已完成 1 / 2')).toBeInTheDocument()
    expect(JSON.parse(localStorage.getItem('hilda:checklist:c-check') ?? 'null')).toEqual(['二条城本丸御殿'])
    unmount()

    renderWithProviders(<LiveTripPanels tab="plan" data={kyoto} conversationId="c-check" />)
    expect(screen.getByRole('button', { name: /二条城本丸御殿/ })).toHaveAttribute('aria-pressed', 'true')
    await user.click(screen.getByRole('button', { name: /二条城本丸御殿/ }))
    expect(screen.getByRole('button', { name: /二条城本丸御殿/ })).toHaveAttribute('aria-pressed', 'false')
    expect(JSON.parse(localStorage.getItem('hilda:checklist:c-check') ?? 'null')).toEqual([])
  })

  it('另一段对话的勾选互不影响', () => {
    localStorage.setItem('hilda:checklist:c-other-a', JSON.stringify(['二条城本丸御殿']))
    renderWithProviders(<LiveTripPanels tab="plan" data={kyoto} conversationId="c-other-b" />)
    expect(screen.getByRole('button', { name: /二条城本丸御殿/ })).toHaveAttribute('aria-pressed', 'false')
  })

  it('本机存储不可用时仍能勾选', async () => {
    const user = userEvent.setup()
    const spy = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('blocked', 'SecurityError')
    })
    renderWithProviders(<LiveTripPanels tab="plan" data={kyoto} conversationId="c-blocked" />)
    await user.click(screen.getByRole('button', { name: /二条城本丸御殿/ }))
    expect(screen.getByRole('button', { name: /二条城本丸御殿/ })).toHaveAttribute('aria-pressed', 'true')
    spy.mockRestore()
  })
})

describe('手机底部面板', () => {
  it('封面下是行程、清单、酒店三个标签；有路线结果时多一个路线标签', () => {
    const { rerender } = renderWithProviders(<MobileTrip data={kyoto} conversationId="c-tabs" />)
    const tabs = () => within(screen.getByRole('tablist', { name: '你的行程' })).getAllByRole('tab').map((tab) => tab.textContent)
    expect(tabs()).toEqual(['行程', '清单', '酒店'])
    expect(screen.getByRole('button', { name: '保存行程' })).toBeInTheDocument()
    rerender(<MobileTrip data={{ ...kyoto, routes: [hotel('r1', 'Philosopher’s Path')] }} conversationId="c-tabs" />)
    expect(tabs()).toEqual(['行程', '清单', '酒店', '路线'])
  })

  it('行程页只显示一行提醒，点开后进入清单标签', async () => {
    const { user } = renderWithProviders(<MobileTrip data={kyoto} conversationId="c-remind" />)
    expect(screen.queryByRole('region', { name: '出发前要办' })).toBeNull()
    await user.click(screen.getByRole('button', { name: /还有 2 项未完成/ }))
    expect(screen.getByRole('tab', { name: '清单' })).toHaveAttribute('aria-selected', 'true')
    await user.click(screen.getByRole('button', { name: /买交通 IC 卡/ }))
    expect(screen.getByText('已完成 1 / 2')).toBeInTheDocument()
    await user.click(screen.getByRole('tab', { name: '行程' }))
    expect(screen.getByRole('button', { name: /还有 1 项未完成/ })).toBeInTheDocument()
  })
})

it('桌面顶栏的标签同手机一样只在有结果时给出路线和热点，清单留在行程页里', () => {
  const tabs = () => within(screen.getByRole('tablist', { name: '你的行程' })).getAllByRole('tab').map((tab) => tab.textContent)
  const { rerender } = renderWithProviders(<PanelTabs tabs={panelTabs(kyoto)} tab="plan" onChange={() => {}} />)
  expect(tabs()).toEqual(['行程', '酒店'])
  rerender(<PanelTabs tabs={panelTabs({ ...kyoto, routes: [hotel('r1', 'Philosopher’s Path')], hotspots: [hotel('s1', 'Nishiki Market')] })} tab="plan" onChange={() => {}} />)
  expect(tabs()).toEqual(['行程', '酒店', '路线', '热点'])
})

describe('边写边显示的行程', () => {
  /** The trip a `draft` event carries once its first `count` days are written. */
  const written = (count: number): TripView => ({
    ...kyoto,
    stayPlan: [],
    days: kyoto.days.slice(0, count),
    tip: count ? kyoto.tip : null,
    todos: count ? kyoto.todos : [],
  })

  /** The panel wired to a real stream store, the way ChatScreen wires it. */
  function Streamed({ store, mobile = false }: { store: ReturnType<typeof createAIUIStore>; mobile?: boolean }) {
    const { draft, trip, markPlayed } = useStore(store)
    const data = draft.status === 'writing' ? draft.trip : (trip ?? null)
    return mobile
      ? <MobileTrip data={data} draft={draft} markPlayed={markPlayed} conversationId="c-stream" />
      : <LiveTripPanels tab="plan" data={data} draft={draft} markPlayed={markPlayed} conversationId="c-stream" />
  }

  function stream() {
    const store = createAIUIStore()
    store.getState().begin('r1', 'c-stream')
    return {
      store,
      draft: (count: number) => act(() => store.getState().receive('r1', { type: 'draft', trip: written(count) })),
      done: () => act(() => store.getState().receive('r1', { type: 'done', message: makeMessage({ role: 'ASSISTANT' }), components: [], trip: kyoto })),
      played: () => {
        const { draft } = store.getState()
        return draft.status === 'none' ? null : draft.played
      },
    }
  }

  const dayTiles = () => within(screen.getByRole('radiogroup', { name: '选择哪一天' })).getAllByRole('radio')
  const skeleton = () => screen.queryByText(/^第 \d 天$/)?.closest('[aria-busy="true"]') ?? null
  /** The element that carries a day's or the tip's entrance. */
  const animated = (text: string) => {
    const element = screen.getByText(text)
    return element.tagName === 'H2' ? element.parentElement : element
  }
  /** Whether it played its entrance: an entrance leaves the opacity it animates on the element. */
  const entered = (text: string) => animated(text)?.style.opacity !== ''

  it('第一天写好前：每个日期一天，选中的一天是骨架，不显示 Markdown 或空态', () => {
    const { store, draft } = stream()
    renderWithProviders(<Streamed store={store} />)
    act(() => store.getState().receive('r1', { type: 'draft', trip: { ...written(0), itineraryMarkdown: '## 京都行程草稿' } }))
    expect(dayTiles().map((d) => d.textContent)).toEqual(['周日22', '周一23', '周二24', '周三25', '周四26'])
    expect(dayTiles()[0]).toHaveAttribute('aria-checked', 'true')
    expect(skeleton()).toHaveTextContent('第 1 天')
    expect(screen.queryByRole('heading', { name: '京都行程草稿' })).toBeNull()
    expect(screen.queryByText('尚无行程草稿')).toBeNull()
    draft(1)
    expect(skeleton()).toBeNull()
  })

  it('第一天到达时提示、清单和第一天入场，各记一次', () => {
    const { store, draft, played } = stream()
    renderWithProviders(<Streamed store={store} />)
    draft(0)
    draft(1)
    expect(animated('京都站周边 · 东本愿寺')).toHaveStyle({ opacity: '0' })
    expect(animated('红叶季人多：清水寺、东福寺一带早出门')).toHaveStyle({ opacity: '0' })
    expect(screen.getByRole('region', { name: '出发前要办' })).toBeInTheDocument()
    expect(played()).toEqual(new Set(['brief', 0]))
  })

  it('其他天到达时不动，第一次选中时才入场', async () => {
    const { store, draft, played } = stream()
    const { user } = renderWithProviders(<Streamed store={store} />)
    draft(1)
    draft(2)
    expect(played()).toEqual(new Set(['brief', 0]))
    await user.click(dayTiles()[1])
    expect(entered('伏见稻荷大社 · 东福寺')).toBe(true)
    expect(played()).toEqual(new Set(['brief', 0, 1]))
    await user.click(dayTiles()[0])
    expect(entered('京都站周边 · 东本愿寺')).toBe(false)
  })

  it('选中还没写到的一天显示骨架，写到时入场', async () => {
    const { store, draft, played } = stream()
    const { user } = renderWithProviders(<Streamed store={store} />)
    draft(1)
    await user.click(dayTiles()[1])
    expect(skeleton()).toHaveTextContent('第 2 天')
    draft(2)
    expect(skeleton()).toBeNull()
    expect(entered('伏见稻荷大社 · 东福寺')).toBe(true)
    expect(played()).toEqual(new Set(['brief', 0, 1]))
  })

  it('重新生成时回到第一天，不停在旧行程选中的那天', async () => {
    const store = createAIUIStore()
    const { user } = renderWithProviders(<Streamed store={store} />)
    act(() => store.setState({ trip: kyoto }))
    await user.click(dayTiles()[2])
    act(() => store.getState().begin('r2', 'c-stream'))
    act(() => store.getState().receive('r2', { type: 'draft', trip: written(0) }))
    expect(dayTiles()[0]).toHaveAttribute('aria-checked', 'true')
    expect(skeleton()).toHaveTextContent('第 1 天')
  })

  it('撤回的天回来时再次入场', () => {
    const { store, draft, played } = stream()
    renderWithProviders(<Streamed store={store} />)
    draft(1)
    draft(0)
    expect(skeleton()).toHaveTextContent('第 1 天')
    expect(screen.queryByText('红叶季人多：清水寺、东福寺一带早出门')).toBeNull()
    draft(1)
    expect(entered('京都站周边 · 东本愿寺')).toBe(true)
    expect(played()).toEqual(new Set(['brief', 0]))
  })

  it('写作中住宿卡片和封面不写晚数安排，完成后补上', () => {
    const { store, draft, done } = stream()
    renderWithProviders(<Streamed store={store} />)
    draft(1)
    const facts = () => within(screen.getByRole('region', { name: '住宿' })).getAllByRole('definition').map((dd) => dd.previousElementSibling?.textContent)
    expect(within(screen.getByRole('region', { name: '住宿' })).getByText('Hotel Granvia Kyoto')).toBeInTheDocument()
    expect(facts()).toEqual(['早餐'])
    expect(screen.getByText('11月22日 – 26日 · 1 人 · 4 晚')).toBeInTheDocument()
    done()
    expect(facts()).toEqual(['入住', '退房', '早餐'])
    expect(screen.getByText('11月22日 – 26日 · 1 人 · 4 晚不换酒店')).toBeInTheDocument()
  })

  it('完成后重新打开面板：入过场的部分不再入场，没选过的天选中时入场', async () => {
    const { store, draft, done, played } = stream()
    const { user, unmount } = renderWithProviders(<Streamed store={store} mobile />)
    draft(1)
    done()
    unmount()
    renderWithProviders(<Streamed store={store} mobile />)
    expect(entered('京都站周边 · 东本愿寺')).toBe(false)
    await user.click(dayTiles()[1])
    expect(entered('伏见稻荷大社 · 东福寺')).toBe(true)
    expect(played()).toEqual(new Set(['brief', 0, 1]))
  })

  it('停止后不留草稿里的天', () => {
    const { store, draft } = stream()
    renderWithProviders(<Streamed store={store} />)
    draft(1)
    act(() => store.getState().cancel('r1'))
    expect(screen.queryByRole('heading', { name: '京都站周边 · 东本愿寺' })).toBeNull()
    expect(screen.getByText('还没有行程')).toBeInTheDocument()
  })

  it('手机清单页在第一天写好前显示骨架', async () => {
    const { store, draft } = stream()
    const { user, container } = renderWithProviders(<Streamed store={store} mobile />)
    draft(0)
    await user.click(screen.getByRole('tab', { name: '清单' }))
    expect(container.querySelector('[aria-busy="true"]')).toBeInTheDocument()
    expect(screen.queryByText('出发前无待办')).toBeNull()
    draft(1)
    expect(screen.getByRole('button', { name: /买交通 IC 卡/ })).toBeInTheDocument()
  })

  it('保存的行程从不入场', async () => {
    const markPlayed = vi.fn()
    const { user } = renderWithProviders(<LiveTripPanels tab="plan" data={kyoto} markPlayed={markPlayed} conversationId="c-saved" />)
    expect(entered('京都站周边 · 东本愿寺')).toBe(false)
    expect(entered('红叶季人多：清水寺、东福寺一带早出门')).toBe(false)
    await user.click(dayTiles()[1])
    expect(entered('伏见稻荷大社 · 东福寺')).toBe(false)
    expect(markPlayed).not.toHaveBeenCalled()
  })
})

describe('草稿与空态', () => {
  it('还没有按天拆分时显示行程全文，没有全文时显示尚无草稿蓝图', () => {
    const collecting = makeTripView({ status: 'collecting', destination: '杭州', itineraryMarkdown: null })
    const { rerender } = renderWithProviders(<LiveTripPanels tab="plan" data={collecting} conversationId="c-md" />)
    expect(screen.getByText('完善需求中')).toBeInTheDocument()
    expect(screen.getByTestId('plan-blueprint')).toHaveTextContent('尚无行程草稿')
    rerender(<LiveTripPanels tab="plan" data={{ ...collecting, status: 'draft', itineraryMarkdown: '## 杭州行程草稿' }} conversationId="c-md" />)
    expect(screen.queryByTestId('plan-blueprint')).toBeNull()
    expect(screen.getByRole('heading', { name: '杭州行程草稿' })).toBeInTheDocument()
  })

  it('没有数据时行程页显示静态蓝图且不可交互，其他页保持空态', () => {
    const { rerender } = renderWithProviders(<LiveTripPanels tab="plan" data={null} conversationId={null} />)
    expect(screen.getByRole('heading', { name: '你的行程' })).toBeInTheDocument()
    const blueprint = screen.getByTestId('plan-blueprint')
    expect(blueprint).toHaveTextContent('还没有行程')
    expect(within(blueprint).queryByRole('radio')).toBeNull()
    expect(within(blueprint).queryByRole('button')).toBeNull()
    expect(blueprint.querySelector('[aria-busy="true"]')).toBeNull()

    rerender(<LiveTripPanels tab="hotels" data={null} conversationId={null} />)
    expect(screen.queryByTestId('plan-blueprint')).toBeNull()
    expect(screen.getByText('还没有行程')).toBeInTheDocument()
  })

  it('手机面板在尚无行程时禁用保存按钮，有行程后可用', () => {
    const { rerender } = renderWithProviders(<MobileTrip data={null} conversationId={null} />)
    expect(screen.getByTestId('plan-blueprint')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '保存行程' })).toBeDisabled()
    rerender(<MobileTrip data={kyoto} conversationId="c-mobile" />)
    expect(screen.getByRole('button', { name: '保存行程' })).toBeEnabled()
  })
})

const lisbon = makeTripView({
  itineraryMarkdown: '## 里斯本行程草稿',
  hotels: [hotel('h1', 'Casa do Fado'), hotel('h2', 'Old Town Rooms')],
})
const drafted: TripView = {
  ...lisbon,
  stayPlan: [{ nights: { from: 0, to: 1 }, stay: hotel('h1', 'Casa do Fado'), options: [hotel('h1', 'Casa do Fado'), hotel('h2', 'Old Town Rooms')] }],
}

it('有行程时酒店页按连续的晚上分组，选另一家酒店会发出 choose_stay', async () => {
  const user = userEvent.setup()
  const onCommand = vi.fn()
  const { rerender } = renderWithProviders(<LiveTripPanels tab="hotels" data={drafted} onCommand={onCommand} conversationId="c-hotels" />)
  const group = screen.getByRole('radiogroup', { name: '第 1–2 晚' })
  const radios = screen.getAllByRole('radio')
  expect(group).toContainElement(radios[0])
  expect(radios[0]).toHaveAttribute('aria-checked', 'true')
  expect(radios[0]).toBeDisabled()
  await user.click(radios[1])
  expect(onCommand).toHaveBeenCalledWith({ type: 'choose_stay', ref: 'h2', nights: { from: 0, to: 1 } })
  // The selection follows the server, not the click.
  expect(radios[1]).toHaveAttribute('aria-checked', 'false')
  rerender(<LiveTripPanels tab="hotels" data={drafted} onCommand={onCommand} busy conversationId="c-hotels" />)
  expect(screen.getAllByRole('radio')[1]).toBeDisabled()
})

it('半程自理住宿时不渲染无候选酒店的空白分段标题', () => {
  const partialOwnStay: TripView = {
    ...lisbon,
    stayPlan: [
      { nights: { from: 0, to: 1 }, stay: null, options: [] },
      { nights: { from: 2, to: 4 }, stay: hotel('h1', 'Casa do Fado'), options: [hotel('h1', 'Casa do Fado')] },
    ],
  }
  renderWithProviders(<LiveTripPanels tab="hotels" data={partialOwnStay} onCommand={vi.fn()} conversationId="c-own" />)
  expect(screen.queryByRole('radiogroup', { name: '第 1–2 晚' })).toBeNull()
  expect(screen.getByRole('radiogroup', { name: '第 3–5 晚' })).toBeInTheDocument()
})

it('酒店页用卡片列表，可选择，并显示所选酒店的价格和预订', async () => {
  const user = userEvent.setup()
  renderWithProviders(<LiveTripPanels tab="hotels" data={lisbon} conversationId="c-list" />)
  const radios = within(screen.getByRole('radiogroup', { name: '酒店' })).getAllByRole('radio')
  expect(radios).toHaveLength(2)
  expect(radios[0]).toHaveAttribute('aria-checked', 'true')
  await user.click(radios[1])
  expect(radios[1]).toHaveAttribute('aria-checked', 'true')
  expect(screen.getByRole('link', { name: /Old Town Rooms/ })).toHaveAttribute('href', 'https://rollinggo.ai/h/1')
})

it('路线页的结果可用键盘选择，价格随所选结果变化', async () => {
  const user = userEvent.setup()
  const route = (ref: string, name: string, amount: number): ResultItem => ({ ...hotel(ref, name), amenities: [], price: { amount, currency: 'EUR' } })
  renderWithProviders(<LiveTripPanels tab="routes" data={{ ...lisbon, routes: [route('r1', 'Alfama walk', 118), route('r2', 'Belém by tram', 240)] }} conversationId="c-routes" />)
  const radios = within(screen.getByRole('radiogroup', { name: '路线' })).getAllByRole('radio')
  expect(screen.getByText('€118')).toBeInTheDocument()
  await user.tab()
  await user.tab()
  expect(radios[1]).toHaveFocus()
  await user.keyboard('{Enter}')
  expect(radios[1]).toHaveAttribute('aria-checked', 'true')
  expect(screen.getByText('€240')).toBeInTheDocument()
  expect(screen.queryByText('€118')).toBeNull()
})

it('地图按目的地匹配对应的城市装饰图案', () => {
  expect(cityMotif('京都')).toBe('maple')
  expect(cityMotif('Tokyo')).toBe('sakura')
  expect(cityMotif('北海道札幌')).toBe('snow')
  expect(cityMotif('冲绳那霸')).toBe('coastal')
  expect(cityMotif('北京')).toBe('ginkgo')
  expect(cityMotif('Paris')).toBe('metro')
  expect(cityMotif('里斯本')).toBe('compass')
  expect(cityMotif(null)).toBe('compass')

  const { rerender } = renderWithProviders(<LiveTripPanels tab="plan" data={kyoto} conversationId="c-motif" />)
  expect(screen.getByTestId('day-map')).toHaveAttribute('data-motif', 'maple')
  rerender(<LiveTripPanels tab="plan" data={{ ...kyoto, destination: '东京' }} conversationId="c-motif" />)
  expect(screen.getByTestId('day-map')).toHaveAttribute('data-motif', 'sakura')
})
