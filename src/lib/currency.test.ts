import { describe, expect, it } from 'vitest'
import { convert, currencyOfCountry, detectRegion, isCurrency, orderMoney, round2 } from './currency'
import { formatLeft } from './serverTime'
import { heldUntil, holdText, parseTime } from './shop'

// These vectors are the same ones as in the admin repo (supabase/functions/_shared/money.test.ts): the browser and the checkout
// function must reach the same amount to the cent, or the shopper would be charged something other than the total they saw.
describe('money rules (same vectors as the checkout function)', () => {
  it('converts a USD price once, to the cent', () => {
    expect(convert(10, 1.4)).toBe(7.14)
    expect(convert(19.99, 1.39621492361514)).toBe(14.32)
    expect(convert(24.5, 1.1977119462599184)).toBe(20.46)
    expect(convert(7.25, 1.1977119462599184)).toBe(6.05)
    expect(convert(0.01, 1.4)).toBe(0.01)
    expect(convert(5, 1)).toBe(5)
    expect(convert(34.99, 1.3962)).toBe(25.06)
    expect(convert(34.99, 1.1977)).toBe(29.21)
  })
  it('sums the rounded cents, so a quantity never drifts from the unit price', () => {
    expect(round2(convert(19.99, 1.396215) * 3)).toBe(42.96)
    expect(round2(0.1 + 0.2)).toBe(0.3)
  })
})

describe('currency of a country', () => {
  it('uses pounds for the UK, euros for Europe, dollars elsewhere', () => {
    expect(currencyOfCountry('GB')).toBe('GBP')
    for (const c of ['DE', 'FR', 'IE', 'NL', 'ES', 'IT', 'PT', 'AT', 'BE', 'FI', 'GR']) expect(currencyOfCountry(c)).toBe('EUR')
    for (const c of ['US', 'CA', 'AU', 'IN', 'BD', 'JP', 'BR']) expect(currencyOfCountry(c)).toBe('USD')
  })
  it('knows what a currency is', () => {
    expect(isCurrency('GBP')).toBe(true)
    expect(isCurrency('gbp')).toBe(false)
    expect(isCurrency('JPY')).toBe(false)
    expect(isCurrency(undefined)).toBe(false)
  })
})

describe('region detection (browser only: time zone, then language)', () => {
  it('finds the UK, euro countries and the US from the time zone', () => {
    expect(detectRegion('Europe/London', ['en-US'])).toEqual({ country: 'GB', currency: 'GBP' })
    expect(detectRegion('Europe/Berlin', ['en-US'])).toEqual({ country: 'DE', currency: 'EUR' })
    expect(detectRegion('Europe/Dublin', ['en-GB'])).toEqual({ country: 'IE', currency: 'EUR' })
    expect(detectRegion('America/New_York', ['en-US'])).toEqual({ country: 'US', currency: 'USD' })
    expect(detectRegion('America/Los_Angeles', ['en-US'])).toEqual({ country: 'US', currency: 'USD' })
    expect(detectRegion('Pacific/Honolulu', [])).toEqual({ country: 'US', currency: 'USD' })
  })
  it('finds Canada and Australia, which are not US zones', () => {
    expect(detectRegion('America/Toronto', ['en-CA'])).toEqual({ country: 'CA', currency: 'USD' })
    expect(detectRegion('Australia/Sydney', ['en-AU'])).toEqual({ country: 'AU', currency: 'USD' })
  })
  it('shows euros for other European zones and dollars for the rest of the world', () => {
    expect(detectRegion('Europe/Athens', ['el'])).toEqual({ currency: 'EUR' })
    expect(detectRegion('Europe/Bucharest', ['ro'])).toEqual({ currency: 'EUR' })
    expect(detectRegion('Asia/Dhaka', ['bn-BD'])).toEqual({ currency: 'USD' })
    expect(detectRegion('America/Sao_Paulo', ['pt-BR'])).toEqual({ currency: 'USD' })
  })
  it('does not call a Brit in Thailand a Thai: the zone wins over the language', () => {
    expect(detectRegion('Asia/Bangkok', ['en-GB'])).toEqual({ currency: 'USD' })
  })
  it('falls back to the browser language when the zone says nothing', () => {
    expect(detectRegion('UTC', ['en-GB'])).toEqual({ country: 'GB', currency: 'GBP' })
    expect(detectRegion('Etc/UTC', ['fr-FR', 'en'])).toEqual({ country: 'FR', currency: 'EUR' })
    expect(detectRegion(undefined, ['en-US'])).toEqual({ country: 'US', currency: 'USD' })
  })
  it('falls back to pounds when nothing at all is known', () => {
    expect(detectRegion(undefined, [])).toEqual({ currency: 'GBP' })
    expect(detectRegion('UTC', ['en'])).toEqual({ currency: 'GBP' })
  })
})

describe('order amounts', () => {
  it('shows an order in the currency it was paid in', () => {
    expect(orderMoney(12.5, 'usd')).toBe('$12.50')
    expect(orderMoney('12.5', 'gbp')).toBe('£12.50')
    expect(orderMoney(12.5, 'eur')).toMatch(/^€12\.50$/)
  })
  it('treats a missing or unknown currency as dollars (old orders)', () => {
    expect(orderMoney(3, null)).toBe('$3.00')
    expect(orderMoney(3, 'xyz')).toBe('$3.00')
  })
})

describe('cancel window times', () => {
  it('reads the timestamps PostgreSQL sends', () => {
    const ms = Date.UTC(2026, 11, 9, 7, 34, 48, 352)
    expect(parseTime('2026-12-09T07:34:48.352762+00:00')).toBe(ms)
    expect(parseTime('2026-12-09 07:34:48.352762+00')).toBe(ms)
    expect(parseTime('2026-12-09T07:34:48.352Z')).toBe(ms)
    expect(parseTime('2026-12-09T09:34:48.352762+02:00')).toBe(ms)
    expect(parseTime('2026-12-09T07:34:48+00:00')).toBe(Date.UTC(2026, 11, 9, 7, 34, 48))
  })
  it('is NaN for rubbish instead of a wrong time', () => {
    expect(parseTime('soon')).toBeNaN()
  })
  it('formats the time left', () => {
    expect(formatLeft(6_125_000)).toBe('1h 42m 05s')
    expect(formatLeft(125_000)).toBe('2m 05s')
    expect(formatLeft(9_000)).toBe('9s')
    expect(formatLeft(100)).toBe('1s') // never shows 0s while there is still time
    expect(formatLeft(0)).toBe('0s')
    expect(formatLeft(-5_000)).toBe('0s')
    expect(formatLeft(7_200_000)).toBe('2h 00m 00s')
  })
  it('names the window length', () => {
    expect(holdText(120)).toBe('2 hours')
    expect(holdText(60)).toBe('1 hour')
    expect(holdText(90)).toBe('90 minutes')
    expect(holdText(30)).toBe('30 minutes')
  })
  it('only holds paid, real orders that have not gone to Gelato', () => {
    const base = { status: 'paid', is_test: false, gelato_order_id: null, place_at: '2026-12-09T09:34:48+00:00' }
    expect(heldUntil(base)).toBe(Date.UTC(2026, 11, 9, 9, 34, 48))
    expect(heldUntil({ ...base, gelato_order_id: 'woo:12' })).toBeNull() // sent: too late to cancel
    expect(heldUntil({ ...base, status: 'processing' })).toBeNull()
    expect(heldUntil({ ...base, status: 'cancelled' })).toBeNull()
    expect(heldUntil({ ...base, is_test: true })).toBeNull()
    expect(heldUntil({ ...base, place_at: null })).toBeNull() // orders paid before the cancel window existed
  })
})
