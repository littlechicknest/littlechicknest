import { beforeEach, describe, expect, it } from 'vitest'
import { adConsent, CONSENT_KEY } from './pixel'

// minimal browser stand-ins (tests run in node)
const store = new Map<string, string>()
const g = globalThis as unknown as { localStorage: Pick<Storage, 'getItem'>; document: { cookie: string } }
g.localStorage = { getItem: (k) => store.get(k) ?? null }
g.document = { cookie: '' }
const wp = (level: string[]) => `pressidium_cookie_consent=${encodeURIComponent(JSON.stringify({ level }))}`

describe('adConsent', () => {
  beforeEach(() => { store.clear(); g.document.cookie = '' })
  it('is null until asked', () => expect(adConsent()).toBe(null))
  it('follows the shop choice first', () => {
    store.set(CONSENT_KEY, 'no'); g.document.cookie = wp(['necessary', 'targeting'])
    expect(adConsent()).toBe(false)
  })
  it('uses the WordPress banner choice', () => {
    g.document.cookie = `a=1; ${wp(['necessary', 'targeting'])}`
    expect(adConsent()).toBe(true)
    g.document.cookie = wp(['necessary'])
    expect(adConsent()).toBe(false)
  })
  it('ignores a broken cookie', () => { g.document.cookie = 'pressidium_cookie_consent=%7Bbad'; expect(adConsent()).toBe(null) })
})
