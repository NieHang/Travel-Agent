import { AuthResultSchema, type AuthResult } from '@autix/contracts'
import { API_BASE_URL } from '@/lib/api-base'
import { ApiRequestError, toApiError } from './api-client'
import { authStore, type AuthErrorReason } from './auth-store'

const REFRESH_RETRY_DELAY_MS = 300

type RefreshOutcome =
  | { status: 'authed' }
  | { status: 'guest'; reason: 'reused' | null }
  | { status: 'transient_error'; reason: AuthErrorReason; error: ApiRequestError }
  | { status: 'superseded' }

let inflight: Promise<RefreshOutcome> | null = null
let bootstrap: Promise<void> | null = null

async function requestRefresh(): Promise<AuthResult> {
  let res: Response
  try {
    res = await fetch(`${API_BASE_URL}/api/auth/refresh`, {
      method: 'POST',
      credentials: 'include',
    })
  } catch {
    throw new ApiRequestError('NETWORK', 0)
  }
  if (!res.ok) throw await toApiError(res)
  try {
    return AuthResultSchema.parse(await res.json())
  } catch {
    throw new ApiRequestError('INTERNAL_ERROR', res.status)
  }
}

function isRetryableRefreshError(error: unknown): boolean {
  if (!(error instanceof ApiRequestError)) return false
  return (
    error.code === 'REFRESH_INVALID' ||
    error.code === 'NETWORK' ||
    error.status >= 500
  )
}

function isCredentialFailure(error: unknown): error is ApiRequestError {
  if (!(error instanceof ApiRequestError)) return false
  return (
    error.code === 'REFRESH_REUSED' ||
    error.code === 'REFRESH_INVALID' ||
    error.status === 401 ||
    error.status === 403
  )
}

async function runRefresh(): Promise<RefreshOutcome> {
  // 刷新期间若发生了登出、登录等外部切换，本次结果作废，不写 store
  const generation = authStore.getGeneration()
  try {
    let result: AuthResult
    try {
      result = await requestRefresh()
    } catch (error) {
      if (!isRetryableRefreshError(error)) {
        throw error
      }
      await new Promise((resolve) => setTimeout(resolve, REFRESH_RETRY_DELAY_MS))
      if (authStore.getGeneration() !== generation) {
        return { status: 'superseded' }
      }
      result = await requestRefresh()
    }
    return authStore.setAuthedIfCurrent(generation, result)
      ? { status: 'authed' }
      : { status: 'superseded' }
  } catch (error) {
    if (authStore.getGeneration() !== generation) {
      return { status: 'superseded' }
    }
    if (isCredentialFailure(error)) {
      const reason = error.code === 'REFRESH_REUSED' ? 'reused' : null
      return authStore.setGuestIfCurrent(generation, reason)
        ? { status: 'guest', reason }
        : { status: 'superseded' }
    }
    const apiError =
      error instanceof ApiRequestError
        ? error
        : new ApiRequestError('NETWORK', 0)
    const reason: AuthErrorReason =
      apiError.code === 'NETWORK' ? 'network' : 'server'
    return authStore.setTransientErrorIfCurrent(generation, reason)
      ? { status: 'transient_error', reason, error: apiError }
      : { status: 'superseded' }
  }
}

export function refreshSession(): Promise<RefreshOutcome> {
  inflight ??= runRefresh().finally(() => {
    inflight = null
  })
  return inflight
}

export function bootstrapAuth(): Promise<void> {
  bootstrap ??= refreshSession().then((outcome) => {
    if (outcome.status === 'transient_error') {
      bootstrap = null
    }
  })
  return bootstrap
}

/** 仅测试使用：清掉模块级的单飞与启动状态。 */
export function resetRefreshForTests(): void {
  inflight = null
  bootstrap = null
}
