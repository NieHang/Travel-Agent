import { ErrorCodeSchema, type ErrorCode } from '@autix/contracts'
import { API_BASE_URL } from '@/lib/api-base'
import { authStore } from './auth-store'
import { refreshSession } from './refresh'
import { accountId } from './account-cache'

const DEFAULT_RETRY_AFTER_SECONDS = 60

export class ApiRequestError extends Error {
  constructor(
    readonly code: ErrorCode | 'NETWORK' | 'ABORTED',
    readonly status: number,
    readonly details?: unknown,
    readonly retryAfter?: number,
  ) {
    super(code)
    this.name = 'ApiRequestError'
  }
}

function parseRetryAfter(header: string | null): number {
  if (header && /^\d+$/.test(header.trim())) {
    const seconds = Number(header)
    if (seconds > 0) return seconds
  }
  return DEFAULT_RETRY_AFTER_SECONDS
}

/** 把非 2xx 响应转成 ApiRequestError。 */
export async function toApiError(res: Response): Promise<ApiRequestError> {
  let code: ErrorCode = 'INTERNAL_ERROR'
  let details: unknown
  try {
    const body: unknown = await res.json()
    if (body && typeof body === 'object') {
      const parsed = ErrorCodeSchema.safeParse((body as { code?: unknown }).code)
      if (parsed.success) {
        code = parsed.data
        details = (body as { details?: unknown }).details
      }
    }
  } catch {
    // 响应体不是 JSON：保持 INTERNAL_ERROR
  }
  const retryAfter =
    code === 'RATE_LIMITED'
      ? parseRetryAfter(res.headers.get('Retry-After'))
      : undefined
  return new ApiRequestError(code, res.status, details, retryAfter)
}

async function send(
  path: string,
  init: RequestInit | undefined,
  token: string | null,
): Promise<Response> {
  const headers = new Headers(init?.headers)
  if (token) headers.set('Authorization', `Bearer ${token}`)
  let res: Response
  try {
    res = await fetch(API_BASE_URL + path, {
      ...init,
      headers,
      credentials: 'include',
    })
  } catch (error) {
    // 跨 realm（jsdom 与 Node）时 instanceof DOMException 不可靠，只看 name
    const aborted = (error as { name?: unknown } | null)?.name === 'AbortError'
    throw new ApiRequestError(aborted ? 'ABORTED' : 'NETWORK', 0)
  }
  if (!res.ok) throw await toApiError(res)
  return res
}

function currentToken(): string | null {
  const state = authStore.getState()
  return state.status === 'authed' ? state.accessToken : null
}

/** 成功返回原始 Response（供 SSE 读流）；非 2xx 抛 ApiRequestError。 */
export async function apiFetch(
  path: string,
  init?: RequestInit,
): Promise<Response> {
  const usedToken = currentToken()
  const usedAccount = accountId()
  const checkAccount = () => {
    if (usedAccount !== null && usedAccount !== accountId()) throw new ApiRequestError('ABORTED', 0)
  }
  const attempt = async (token: string | null) => {
    checkAccount()
    const response = await send(path, init, token)
    checkAccount()
    return response
  }
  try {
    return await attempt(usedToken)
  } catch (error) {
    if (!(error instanceof ApiRequestError) || error.code !== 'TOKEN_EXPIRED') {
      throw error
    }
    // 带着 token 发出的请求失败时，会话已被别处判为 guest（如 REFRESH_REUSED）：
    // 不再刷新，保留原因，避免再打一次服务端
    if (usedToken !== null && authStore.getState().status === 'guest') throw error
    checkAccount()
    // 并发请求中别人已经换过 token：直接用新 token 重试，不再刷新
    const latest = currentToken()
    if (latest !== null && latest !== usedToken) {
      return attempt(latest)
    }
    const outcome = await refreshSession()
    if (outcome.status === 'transient_error') throw outcome.error
    if (outcome.status === 'superseded') {
      checkAccount()
      throw error
    }
    if (outcome.status !== 'authed') throw error
    return attempt(currentToken())
  }
}

/** A contracts Zod schema; only `parse` is needed, so this package does not depend on zod. */
type ResponseSchema<T> = { parse(data: unknown): T }

/**
 * JSON 便捷封装：响应体在这里按契约校验一次，不符合时抛 INTERNAL_ERROR（保留 status）。
 * body 传对象时自动序列化并加 Content-Type。无响应体的请求用 apiFetch。
 */
export async function api<T>(
  path: string,
  schema: ResponseSchema<T>,
  init?: Omit<RequestInit, 'body'> & { body?: unknown },
): Promise<T> {
  const { body, ...rest } = init ?? {}
  const headers = new Headers(rest.headers)
  if (body !== undefined) headers.set('Content-Type', 'application/json')
  const payload = body === undefined ? undefined : JSON.stringify(body)
  const res = await apiFetch(path, { ...rest, headers, body: payload })
  try {
    const data: unknown = await res.json()
    return schema.parse(data)
  } catch {
    throw new ApiRequestError('INTERNAL_ERROR', res.status)
  }
}
