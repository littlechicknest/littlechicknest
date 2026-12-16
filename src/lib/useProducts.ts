import { availableCurrencies, setRates } from './currency'
import { useEffect, useState, useSyncExternalStore } from 'react'
import { asModels, asPrices, asVariants, asZones, DEFAULT_CONFIG, ownWords, safeUrl, type Product, type ShopConfig } from './shop'
import { supabase } from './supabase'

// shortcut: loads the whole active catalog once per page load; move to paginated RPC past ~500 products
let cache: Promise<Product[]> | null = null

function load(): Promise<Product[]> {
  // the rates come first (they are tiny), so a first-time visitor's prices never flash in dollars before turning into pounds or euros
  cache ??= Promise.all([Promise.resolve(supabase.rpc('shop_products')), loadRates()]).then(([{ data, error }]) => {
    if (error) {
      cache = null
      throw error
    }
    const list = (data ?? []).map((p) => ({ ...p, description: p.description && ownWords(p.description), price: Number(p.price), prices: asPrices(p.prices), variants: asVariants(p.variants), size_guide: p.size_guide as unknown as string[][][], models: asModels(p.models) }))
    loaded.forEach((f) => f(list)) // a retry that succeeds also reaches hooks whose first load failed (e.g. the cart)
    return list
  })
  return cache
}
const loaded = new Set<(p: Product[]) => void>()

export function useProducts() {
  const [products, setProducts] = useState<Product[] | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let active = true
    const ok = (p: Product[]) => { if (active) { setProducts(p); setError(null) } }
    loaded.add(ok)
    load().then(ok, (e: Error) => active && setError(e.message || 'Could not load products'))
    return () => { active = false; loaded.delete(ok) }
  }, [])

  return { products, error, loading: !products && !error }
}

// true once the server has answered during this page load (remembered rates from an earlier visit may be old)
let ratesLoad: Promise<boolean> | null = null
function loadRates(): Promise<boolean> {
  ratesLoad ??= Promise.resolve(supabase.rpc('shop_rates')).then(({ data, error }) => {
    if (error) { ratesLoad = null; return false } // a later mount retries
    setRates(data)
    return true
  }, () => { ratesLoad = null; return false })
  return ratesLoad
}

/** Fetches the rates again (after the server says a price changed). */
export const refreshRates = () => { ratesLoad = null; return loadRates() }
/** Fetches prices and rates again (after the server says a price changed): every mounted hook gets the new catalog. */
export const refreshPrices = () => { cache = null; ratesLoad = null; return load().then(() => true, () => false) }

/** Loads the currency rates once per page load. `fresh` = the server's current rates are in (checkout waits for it). */
export function useRates() {
  const [fresh, setFresh] = useState(false)
  const [failed, setFailed] = useState(false)
  const [attempt, setAttempt] = useState(0)
  useEffect(() => {
    let active = true
    setFailed(false)
    loadRates().then((v) => { if (active) { setFresh(v); setFailed(!v) } })
    return () => { active = false }
  }, [attempt])
  return { fresh, failed, retry: () => setAttempt((n) => n + 1), hasRates: availableCurrencies().length > 1 }
}

const CONFIG_KEY = 'lcn-config-v2'
function storedConfig(): ShopConfig | null {
  try {
    const c = JSON.parse(localStorage.getItem(CONFIG_KEY) ?? 'null')
    return c?.site_images && Array.isArray(c.zones) ? { cancel_minutes: DEFAULT_CONFIG.cancel_minutes, ...c } : null
  } catch { return null }
}
type ConfigState = {
  /** last known settings: fresh from the server, or remembered from an earlier visit (fine for display) */
  cfg: ShopConfig | null
  /** loaded from the server during this page load: required before anything depends on the payment mode or prices */
  fresh: boolean
  /** the last request failed (a later mount retries) */
  failed: boolean
}
let cfgState: ConfigState = { cfg: storedConfig(), fresh: false, failed: false }
const cfgSubs = new Set<() => void>()
const setCfgState = (s: ConfigState) => { cfgState = s; cfgSubs.forEach((f) => f()) }
const subscribeCfg = (f: () => void) => { cfgSubs.add(f); return () => { cfgSubs.delete(f) } }
let cfgLoading = false

function loadConfig() {
  if (cfgLoading || cfgState.fresh) return
  cfgLoading = true
  Promise.resolve(supabase.rpc('shop_config')).then(({ data, error }) => {
    const r = data?.[0]
    if (error || !r) return setCfgState({ ...cfgState, failed: true })
    const cfg: ShopConfig = {
      zones: asZones(r.shipping_zones), checkout_mode: r.checkout_mode === 'live' ? 'live' : 'test',
      site_images: Object.fromEntries(Object.entries(r.site_images ?? {}).filter(([, u]) => safeUrl(u))),
      show_unisex: r.show_unisex !== false,
      cancel_minutes: Number(r.cancel_window_minutes) >= 0 && Number.isFinite(Number(r.cancel_window_minutes)) ? Number(r.cancel_window_minutes) : DEFAULT_CONFIG.cancel_minutes,
    }
    try { localStorage.setItem(CONFIG_KEY, JSON.stringify(cfg)) } catch { /* storage blocked */ }
    setCfgState({ cfg, fresh: true, failed: false })
  }, () => setCfgState({ ...cfgState, failed: true })).finally(() => { cfgLoading = false })
}

/** Shop settings with their load status. Every mounted hook sees a later successful load. */
export function useShopConfigState(): ConfigState {
  const s = useSyncExternalStore(subscribeCfg, () => cfgState)
  useEffect(loadConfig, [])
  return s
}
/** Shop settings for display (may be remembered from an earlier visit until fresh ones arrive). */
export const useShopConfig = () => useShopConfigState().cfg
