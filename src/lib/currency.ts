import { useSyncExternalStore } from 'react'

// The currency prices are shown AND charged in. Prices are stored in USD; GBP and EUR use Gelato's own rate (saved by the
// product sync), so a price set in pounds in Gelato shows back exactly. The checkout function converts with the same rate and
// the same rounding (convert/round2 below mirror supabase/functions/_shared/money.ts in the admin repo), so the total the
// shopper sees is the total they are charged.
export type Currency = 'USD' | 'GBP' | 'EUR'
export const CURRENCIES: Currency[] = ['USD', 'GBP', 'EUR']
export const CURRENCY_LABEL: Record<Currency, string> = { USD: '$ USD', GBP: '£ GBP', EUR: '€ EUR' }
export const isCurrency = (c: unknown): c is Currency => typeof c === 'string' && (CURRENCIES as string[]).includes(c)

export const round2 = (n: number) => Math.round(n * 100) / 100
/** A USD amount in another currency, to the cent. `rate` = USD per 1 unit of that currency (e.g. GBP 1.396). */
export const convert = (usd: number, rate: number) => round2(usd / rate)
const goodRate = (r: number) => r > 0.1 && r < 10

/* ------------------------------------------------------------ region */

// Europe pays in euros, the UK in pounds, everywhere else in dollars.
const EUROPE = new Set(['AT', 'BE', 'BG', 'CH', 'CY', 'CZ', 'DE', 'DK', 'EE', 'ES', 'FI', 'FR', 'GR', 'HR', 'HU', 'IE', 'IS', 'IT', 'LI', 'LT', 'LU', 'LV', 'MT', 'NL', 'NO', 'PL', 'PT', 'RO', 'SE', 'SI', 'SK'])
export const currencyOfCountry = (country: string): Currency => (country === 'GB' ? 'GBP' : EUROPE.has(country) ? 'EUR' : 'USD')

const ZONE_COUNTRY: Record<string, string> = {
  'Europe/London': 'GB', 'Europe/Belfast': 'GB', 'Europe/Jersey': 'GB', 'Europe/Guernsey': 'GB', 'Europe/Isle_of_Man': 'GB',
  'Europe/Dublin': 'IE', 'Europe/Paris': 'FR', 'Europe/Berlin': 'DE', 'Europe/Busingen': 'DE', 'Europe/Amsterdam': 'NL', 'Europe/Brussels': 'BE',
  'Europe/Madrid': 'ES', 'Atlantic/Canary': 'ES', 'Africa/Ceuta': 'ES', 'Europe/Rome': 'IT', 'Europe/Lisbon': 'PT', 'Atlantic/Madeira': 'PT', 'Atlantic/Azores': 'PT',
  'Europe/Vienna': 'AT', 'Europe/Copenhagen': 'DK', 'Europe/Stockholm': 'SE', 'Europe/Oslo': 'NO', 'Europe/Helsinki': 'FI', 'Europe/Warsaw': 'PL', 'Europe/Zurich': 'CH',
  'Pacific/Auckland': 'NZ', 'Pacific/Chatham': 'NZ', 'Pacific/Honolulu': 'US',
}
const CA_ZONE = /^(America\/(Toronto|Vancouver|Edmonton|Winnipeg|Halifax|St_Johns|Regina|Montreal|Moncton|Glace_Bay|Goose_Bay|Iqaluit|Whitehorse|Yellowknife|Dawson|Dawson_Creek|Fort_Nelson|Inuvik|Rankin_Inlet|Resolute|Cambridge_Bay|Swift_Current|Thunder_Bay|Nipigon|Rainy_River|Pangnirtung|Atikokan|Blanc-Sablon|Creston)|Canada\/.+)$/
const US_ZONE = /^(America\/(New_York|Chicago|Denver|Los_Angeles|Phoenix|Anchorage|Detroit|Boise|Juneau|Adak|Nome|Sitka|Menominee|Metlakatla|Yakutat|Indiana\/.+|Kentucky\/.+|North_Dakota\/.+)|US\/.+)$/
const EUROPE_ZONE = /^(Europe\/|Atlantic\/(Faroe|Reykjavik)|Arctic\/Longyearbyen)/
const WORLD_ZONE = /^(America|Asia|Africa|Australia|Pacific|Indian|Antarctica|Atlantic)\//

const zoneCountry = (tz: string) =>
  ZONE_COUNTRY[tz] ?? (CA_ZONE.test(tz) ? 'CA' : US_ZONE.test(tz) ? 'US' : tz.startsWith('Australia/') ? 'AU' : undefined)

const languageRegion = (lang: string) => {
  try { return new Intl.Locale(lang).region } catch { return /[-_]([A-Za-z]{2})\b/.exec(lang)?.[1]?.toUpperCase() }
}

/**
 * Where the shopper is, worked out in the browser from its time zone (and language when the zone says nothing, e.g. UTC).
 * Nothing is sent anywhere. `country` is only known for the places we deliver to; `currency` is always set.
 */
export function detectRegion(timeZone: string | undefined, languages: readonly string[]): { country?: string; currency: Currency } {
  const tz = timeZone ?? ''
  const country = zoneCountry(tz)
  if (country) return { country, currency: currencyOfCountry(country) }
  if (EUROPE_ZONE.test(tz)) return { currency: 'EUR' }
  if (WORLD_ZONE.test(tz)) return { currency: 'USD' } // somewhere else: dollars
  // UTC, Etc/GMT or nothing at all (privacy browsers): the browser language may still name a country
  const fromLanguage = languages.map(languageRegion).find(Boolean)
  if (fromLanguage) return { country: fromLanguage, currency: currencyOfCountry(fromLanguage) }
  return { currency: 'GBP' } // no clue: pounds, the shop's home currency
}

const detected = (() => {
  try { return detectRegion(Intl.DateTimeFormat().resolvedOptions().timeZone, navigator.languages?.length ? navigator.languages : [navigator.language]) } catch { return detectRegion(undefined, []) }
})()
/** The shopper's country if it could be told (used to pre-select the delivery country). */
export const detectedCountry = detected.country

/* ------------------------------------------------------------ state */

const KEY = 'lcn-currency' // written only when the shopper picks a currency themselves
const RATES_KEY = 'lcn-rates-v1'
const read = (k: string) => { try { return localStorage.getItem(k) } catch { return null } }
const write = (k: string, v: string) => { try { localStorage.setItem(k, v) } catch { /* storage blocked */ } }

const saved = read(KEY)
let chosen: Currency | null = isCurrency(saved) ? saved : null
/** USD per 1 unit of each currency, e.g. { GBP: 1.41 } */
let rates: Partial<Record<Currency, number>> = (() => { try { return JSON.parse(read(RATES_KEY) ?? '{}') ?? {} } catch { return {} } })()

const subs = new Set<() => void>()
const emit = () => subs.forEach((f) => f())
const subscribe = (f: () => void) => { subs.add(f); return () => { subs.delete(f) } }

const rateOf = (c: Currency) => (c === 'USD' ? 1 : Number(rates[c]) > 0 ? Number(rates[c]) : 0)
/** The currency prices are shown and charged in: the shopper's own choice, else their region's; a currency without a known rate falls back to USD. */
export const currency = (): Currency => {
  const want = chosen ?? detected.currency
  return rateOf(want) > 0 ? want : 'USD'
}
/** USD per 1 unit (0 = rate not known yet). */
export const usdRate = (c: Currency) => rateOf(c)
/** The currencies that can be offered right now (USD always; the others once their rate is known). */
export const availableCurrencies = () => CURRENCIES.filter((c) => rateOf(c) > 0)

/** A USD price in the shown currency, converted once to the cent: the number the server will charge. */
export const toLocal = (usd: number) => { const c = currency(); return c === 'USD' ? round2(usd) : convert(usd, rateOf(c)) }

/** Has the shopper picked a currency themselves (or by choosing a delivery country)? */
export const hasChosenCurrency = () => chosen !== null

/** The delivery country decides the currency too: USA -> $, UK -> £, euro countries -> €, anywhere else -> $. A currency without a known rate is skipped. */
export const followCountry = (country: string) => setCurrency(currencyOfCountry(country)) // currency() shows USD until the rate is known

export function setCurrency(c: Currency) {
  chosen = c
  write(KEY, c)
  emit()
}

export function setRates(r: unknown) {
  const next = { ...rates }
  for (const c of ['GBP', 'EUR'] as const) {
    const n = Number((r as Record<string, unknown> | null)?.[c])
    if (goodRate(n)) next[c] = n
  }
  if (next.GBP === rates.GBP && next.EUR === rates.EUR) return
  rates = next
  write(RATES_KEY, JSON.stringify(rates))
  emit()
}

const fmt: Record<Currency, Intl.NumberFormat> = {
  USD: new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' }),
  GBP: new Intl.NumberFormat('en-GB', { style: 'currency', currency: 'GBP' }),
  EUR: new Intl.NumberFormat('en-IE', { style: 'currency', currency: 'EUR' }),
}
/** An amount that is already in `cur` (default: the shown currency), e.g. "£12.34". */
export const money = (amount: number | string | null | undefined, cur: Currency = currency()) => fmt[cur].format(Number(amount ?? 0))
/** An amount in the currency an order was placed in (the database stores it as "gbp"). */
export const orderMoney = (amount: number | string | null | undefined, code: string | null | undefined) => {
  const c = String(code ?? 'usd').toUpperCase()
  return money(amount, isCurrency(c) ? c : 'USD')
}

// the snapshot includes the rates, so a new rate re-renders prices even when the currency stays the same
const snapshot = () => `${currency()}:${rates.GBP ?? 0}:${rates.EUR ?? 0}`
/** Re-renders the calling component when the shown currency or its rate changes. */
export const useCurrency = (): Currency => {
  useSyncExternalStore(subscribe, snapshot, () => 'USD:0:0')
  return currency()
}
