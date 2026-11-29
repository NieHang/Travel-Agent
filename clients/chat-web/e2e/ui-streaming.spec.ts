import { test, expect, type Page } from '@playwright/test'
import { TripStreamEventSchema, type TripStreamEvent } from '@autix/contracts'
import { pickTripDates, registerViaUi } from './helpers'

type Recorded = { turnStreams: string[]; panelTexts: Set<string> }

/** Copies the body of every turn the page streams into `window.turnStreams` as it arrives. */
async function recordTurnStreams(page: Page) {
  await page.addInitScript(() => {
    const streams: string[] = []
    Object.assign(window, { turnStreams: streams })
    const fetch = window.fetch.bind(window)
    window.fetch = async (input, init) => {
      const response = await fetch(input, init)
      const url = input instanceof Request ? input.url : String(input)
      const body = init?.method === 'POST' && /\/api\/conversations\/[^/]+\/messages$/.test(url) ? response.clone().body : null
      if (!body) return response
      const index = streams.push('') - 1
      const reader = body.getReader()
      const decoder = new TextDecoder()
      void (async () => {
        for (let chunk = await reader.read(); !chunk.done; chunk = await reader.read())
          streams[index] += decoder.decode(chunk.value, { stream: true })
      })().catch(() => {})
      return response
    }
  })
}

/** From now on, keeps every distinct text the trip panel shows in `window.panelTexts`. */
async function recordPanelTexts(page: Page) {
  await page.evaluate(() => {
    const texts = new Set<string>()
    Object.assign(window, { panelTexts: texts })
    const record = () => {
      const text = document.querySelector('[data-testid="live-trip-panel"]')?.textContent
      if (text) texts.add(text)
    }
    new MutationObserver(record).observe(document.body, { subtree: true, childList: true, characterData: true })
    record()
  })
}

async function lastTurn(page: Page): Promise<TripStreamEvent[]> {
  const body = await page.evaluate(() => (window as unknown as Recorded).turnStreams.at(-1) ?? '')
  return body
    .split('\n\n')
    .flatMap((block) => block.split('\n').filter((line) => line.startsWith('data: ')))
    .map((line) => TripStreamEventSchema.parse(JSON.parse(line.slice('data: '.length))))
}

test('trip planning commands, panels and refresh recovery', async ({
  page,
}, testInfo) => {
  await recordTurnStreams(page)
  await registerViaUi(page)
  await page.getByRole('textbox').fill('杭州')
  await page.getByRole('button', { name: '发送', exact: true }).click()
  const solo = page
    .getByRole('button', { name: /个人游/ })
    .and(page.locator(':enabled'))
  await expect(solo).toBeVisible()
  await solo.click()
  await pickTripDates(page, 30, 32)
  await page.getByRole('button', { name: '增加一人', exact: true }).click()
  await recordPanelTexts(page)
  await page.getByRole('button', { name: '生成路线草案', exact: true }).click()
  const panel = page.getByTestId('live-trip-panel')
  await expect(
    panel.getByRole('heading', { name: '杭州', exact: true }),
  ).toBeVisible()
  await expect(
    panel.getByRole('heading', { name: '市区漫步', exact: true }),
  ).toBeVisible()
  await expect(
    panel.getByRole('button', { name: /抵达后领取 IC 卡/ }),
  ).toBeVisible()
  await expect(panel.getByText('行程草稿', { exact: true })).toBeVisible()
  await expect(
    page
      .getByRole('button', { name: '确认路线', exact: true })
      .and(page.locator(':enabled')),
  ).toBeInViewport()

  await expect.poll(async () => (await lastTurn(page)).at(-1)?.type).toBe('done')
  const events = await lastTurn(page)
  const drafts = events.flatMap((event) => (event.type === 'draft' ? [event.trip.days] : []))
  const [days = []] = events.flatMap((event) => (event.type === 'done' && event.trip ? [event.trip.days] : []))
  expect(days.length).toBeGreaterThan(1)
  expect(drafts[0], 'the panel gets its skeleton before any day').toEqual([])
  expect(drafts.find((draft) => draft.length === 1), 'day 1 is pushed before done, as done has it').toEqual(days.slice(0, 1))
  const panelTexts = await page.evaluate(() => [...(window as unknown as Recorded).panelTexts])
  expect(
    panelTexts.filter((text) => days.some((day) => text.includes(day.title))),
    'the panel never shows the itinerary markdown',
  ).toEqual([])

  const dayTiles = panel.getByRole('radiogroup', { name: '选择哪一天' }).getByRole('radio')
  await expect(dayTiles).toHaveCount(days.length)
  await dayTiles.nth(1).click()
  await expect(panel.getByRole('heading', { name: days[1].heading, exact: true })).toBeVisible()
  await dayTiles.nth(0).click()
  await page.screenshot({
    path: testInfo.outputPath('ui-streaming-draft.png'),
    fullPage: true,
  })
  await page.reload()
  await expect(
    panel.getByRole('heading', { name: '杭州', exact: true }),
  ).toBeVisible()
  await expect(
    panel.getByRole('heading', { name: '市区漫步', exact: true }),
  ).toBeVisible()
  await expect(
    panel.getByRole('button', { name: /抵达后领取 IC 卡/ }),
  ).toBeVisible()
  await expect(panel.getByText('行程草稿', { exact: true })).toBeVisible()
  const confirm = page
    .getByRole('button', { name: '确认路线', exact: true })
    .and(page.locator(':enabled'))
  await expect(confirm).toBeEnabled()
  await confirm.click()
  await expect(panel.getByText('已确认', { exact: true })).toBeVisible()
  await page.screenshot({
    path: testInfo.outputPath('ui-streaming-confirmed.png'),
    fullPage: true,
  })
})

test('mobile trip sheet uses the same conversation snapshot', async ({
  page,
}, testInfo) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await registerViaUi(page)
  await page.getByRole('textbox').fill('杭州')
  await page.getByRole('button', { name: '发送', exact: true }).click()
  await expect(
    page.getByRole('button', { name: /个人游/ }).and(page.locator(':enabled')),
  ).toBeVisible()
  await page.getByRole('button', { name: '查看行程', exact: true }).click()
  await expect(
    page
      .getByTestId('live-trip-panel')
      .getByRole('heading', { name: '杭州', exact: true }),
  ).toBeVisible()
  await expect(
    page.getByTestId('live-trip-panel').getByText('完善需求中'),
  ).toBeVisible()
  await page.screenshot({
    path: testInfo.outputPath('ui-streaming-mobile.png'),
    fullPage: true,
  })
})
