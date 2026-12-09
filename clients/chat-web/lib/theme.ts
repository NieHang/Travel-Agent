export type ThemePreference = 'light' | 'dark' | 'system'
export type ResolvedTheme = 'light' | 'dark'

export const THEME_COOKIE = 'hilda_theme'
const THEME_EVENT = 'hilda-theme-change'
const DARK_QUERY = '(prefers-color-scheme: dark)'

const isThemePreference = (value: string | undefined): value is ThemePreference =>
  value === 'light' || value === 'dark' || value === 'system'

export function parseThemePreference(raw: string | undefined): ThemePreference {
  return isThemePreference(raw) ? raw : 'system'
}

export function resolveTheme(
  preference: ThemePreference,
  systemDark: boolean,
): ResolvedTheme {
  if (preference === 'light' || preference === 'dark') return preference
  return systemDark ? 'dark' : 'light'
}

export function readThemeCookie(): ThemePreference {
  if (typeof document === 'undefined') return 'system'
  const match = document.cookie
    .split(';')
    .map((part) => part.trim())
    .find((part) => part.startsWith(`${THEME_COOKIE}=`))
  return parseThemePreference(match?.slice(THEME_COOKIE.length + 1))
}

function writeThemeCookie(preference: ThemePreference): void {
  document.cookie = `${THEME_COOKIE}=${preference}; path=/; max-age=31536000; samesite=lax`
}

export function isSystemDark(): boolean {
  if (typeof window === 'undefined' || !window.matchMedia) return false
  return window.matchMedia(DARK_QUERY).matches
}

export function applyThemeToDocument(preference: ThemePreference): ResolvedTheme {
  const resolved = resolveTheme(preference, isSystemDark())
  if (typeof document === 'undefined') return resolved
  const root = document.documentElement
  root.classList.remove('light', 'dark')
  root.classList.add(resolved)
  root.dataset.theme = resolved
  root.style.colorScheme = resolved
  return resolved
}

export function setThemePreference(preference: ThemePreference): ResolvedTheme {
  writeThemeCookie(preference)
  const resolved = applyThemeToDocument(preference)
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new Event(THEME_EVENT))
  }
  return resolved
}

export function subscribeTheme(callback: () => void): () => void {
  if (typeof window === 'undefined') return () => {}
  const media = window.matchMedia?.(DARK_QUERY)
  const onMediaChange = () => {
    if (readThemeCookie() === 'system') {
      applyThemeToDocument('system')
    }
    callback()
  }
  window.addEventListener(THEME_EVENT, callback)
  media?.addEventListener('change', onMediaChange)
  return () => {
    window.removeEventListener(THEME_EVENT, callback)
    media?.removeEventListener('change', onMediaChange)
  }
}

/** Blocking head script that resolves system preference before first paint to prevent FOUC. */
export const THEME_INIT_SCRIPT = `(function(){try{var m=document.cookie.match(/(?:^|; )${THEME_COOKIE}=([^;]*)/);var p=m?m[1]:'system';var d=p==='dark'||(p!=='light'&&window.matchMedia('${DARK_QUERY}').matches);var t=d?'dark':'light';var r=document.documentElement;r.classList.remove('light','dark');r.classList.add(t);r.dataset.theme=t;r.style.colorScheme=t;}catch(e){}})();`
