import { act } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { toast as glassToast } from '@/components/liquid-glass/glass-toast'
import { renderWithProviders } from '@/test/render'
import { Toaster, toast } from './toast'

describe('toast', () => {
  afterEach(() => {
    act(() => {
      glassToast.dismiss()
    })
  })

  it('toast("x") 显示通知文本且不带错误图标', async () => {
    const { findByText } = renderWithProviders(<Toaster />)
    act(() => {
      toast('x')
    })
    const message = await findByText('x')
    expect(message).toBeVisible()
    expect(message.closest('[role="alert"]')).toBeNull()
  })

  it('danger 色调以错误通知呈现', async () => {
    const { findByText } = renderWithProviders(<Toaster />)
    act(() => {
      toast('出错了', { tone: 'danger' })
    })
    const message = await findByText('出错了')
    expect(message).toBeVisible()
    expect(message.closest('[data-type="error"]')).not.toBeNull()
  })
})
