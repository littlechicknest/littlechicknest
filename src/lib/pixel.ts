// Meta Pixel, loaded only after the visitor accepts ad cookies.
// A "yes" on the main WordPress site's banner (Pressidium, same domain) also counts.
const PIXEL_ID = '1456642673297758'
export const CONSENT_KEY = 'lcn-ads-consent' // 'yes' | 'no'

type Fbq = ((...args: unknown[]) => void) & { callMethod?: (...a: unknown[]) => void; queue: unknown[]; push: unknown; loaded: boolean; version: string }
declare global { interface Window { fbq?: Fbq; _fbq?: Fbq } }

function wpConsent(): boolean | null {
  const m = document.cookie.match(/(?:^|; )pressidium_cookie_consent=([^;]*)/)
  if (!m) return null
  try { return (JSON.parse(decodeURIComponent(m[1])).level as string[]).includes('targeting') } catch { return null }
}

/** true = accepted, false = rejected, null = not asked yet */
let memo: boolean | null = null // this page's answer, in case storage is blocked
const cookieConsent = () => { const m = document.cookie.match(/(?:^|; )lcn-ads-consent=(yes|no)/); return m ? m[1] === 'yes' : null }

export function adConsent(): boolean | null {
  if (memo !== null) return memo
  try {
    const v = localStorage.getItem(CONSENT_KEY)
    if (v) return v === 'yes'
  } catch { /* storage blocked */ }
  return cookieConsent() ?? wpConsent()
}

function load() {
  if (window.fbq) return
  const n = function (...args: unknown[]) { if (n.callMethod) n.callMethod(...args); else n.queue.push(args) } as Fbq
  n.push = n; n.loaded = true; n.version = '2.0'; n.queue = []
  window.fbq = window._fbq = n
  const s = document.createElement('script')
  s.async = true
  s.src = 'https://connect.facebook.net/en_US/fbevents.js'
  document.head.appendChild(s)
  n('init', PIXEL_ID)
}

export function setAdConsent(yes: boolean) {
  memo = yes
  try { localStorage.setItem(CONSENT_KEY, yes ? 'yes' : 'no') } catch { /* storage blocked */ }
  // a cookie too, so the choice outlives a reload even when local storage is blocked (it also beats the WordPress banner's answer)
  document.cookie = `lcn-ads-consent=${yes ? 'yes' : 'no'}; path=/; max-age=${60 * 60 * 24 * 365}; SameSite=Lax`
  if (yes) { load(); track('PageView') }
  else if (window.fbq) location.reload() // drop the loaded pixel
}

export function track(event: string, params?: Record<string, unknown>, eventID?: string) {
  if (adConsent() !== true) return
  load()
  window.fbq?.('track', event, params ?? {}, eventID ? { eventID } : undefined)
}
