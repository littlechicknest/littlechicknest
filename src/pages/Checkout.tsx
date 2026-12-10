import { CheckCircle2, ChevronLeft, Clock, CreditCard, FlaskConical, Lock, Mail, PackageCheck, ShieldCheck, Truck } from 'lucide-react'
import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react'
import { track } from '../lib/pixel'
import { Link, useNavigate, useSearchParams } from 'react-router'
import { CancelWindow } from '../components/CancelWindow'
import { AddressBlock, ItemRow, OrderProgress, TestBadge } from '../components/orders'
import { Alert, Empty, Field, Pic, Spinner, useTitle } from '../components/ui'
import { useAuth } from '../context/auth'
import { useCart } from '../context/cart'
import type { Json, Tables } from '../lib/database.types'
import {
  asAddress, asItems, countryName, COUNTRIES, deliveryWindow, EMPTY_ADDRESS, formatLine, formatMoney, formatOrder, holdText, orderNumber, productImage, shippingCost, zoneOf, type Address,
} from '../lib/shop'
import { functionErrorBody, supabase } from '../lib/supabase'
import { detectedCountry, followCountry, hasChosenCurrency, money, round2, toLocal, useCurrency } from '../lib/currency'
import { refreshPrices, useRates, useShopConfigState } from '../lib/useProducts'

type Method = 'standard' | 'express'
const REQUIRED: (keyof Address)[] = ['name', 'line1', 'city', 'postal_code', 'country']
// carriers need the state code in these countries (same rule as create-checkout-session)
const STATE_CODE = ['US', 'CA', 'AU']
const STEPS = ['Basket', 'Details', 'Payment', 'Done']
// set when this browser leaves for Stripe; the confirmation page empties the basket once and removes it
const PAYING_KEY = 'lcn-paying'
type Paying = { at: number; lines: { product_id: string; color: string | null; size: string | null; quantity: number }[] }
const readPaying = (): Paying | null => { try { const p = JSON.parse(localStorage.getItem(PAYING_KEY) ?? 'null'); return p && typeof p.at === 'number' && Array.isArray(p.lines) ? p : null } catch { return null } }
// the delivery country starts as the one the browser's region points to (when we deliver there as a listed country)
const START_ADDRESS: Address = { ...EMPTY_ADDRESS, country: COUNTRIES.some(([c]) => c === detectedCountry) ? detectedCountry! : EMPTY_ADDRESS.country }

function Steps({ at }: { at: number }) {
  return (
    <ol className="mb-8 flex items-center gap-2 text-xs font-medium sm:gap-3" aria-label="Checkout steps">
      {STEPS.map((s, i) => (
        <li key={s} className="flex items-center gap-2 sm:gap-3" aria-current={i === at ? 'step' : undefined}>
          <span className={`flex items-center gap-1.5 ${i <= at ? 'text-olive' : 'text-muted'}`}>
            <span className={`grid size-6 place-items-center rounded-full text-[11px] ${i < at ? 'bg-olive text-white' : i === at ? 'bg-orange text-white' : 'bg-sand/70'}`}>{i + 1}</span>
            <span className={i === at ? 'font-semibold' : 'hidden sm:inline'}>{s}</span>
          </span>
          {i < STEPS.length - 1 && <span className="h-px w-5 bg-sand sm:w-10" />}
        </li>
      ))}
    </ol>
  )
}

export default function Checkout() {
  useTitle('Checkout')
  const { session, profile, profileFailed, refreshProfile, loading: authLoading } = useAuth()
  const { rows, catalog, subtotal, clear, setOpen } = useCart()
  // remembered settings could carry an old payment mode or prices: checkout waits for fresh ones
  const { cfg: anyCfg, fresh, failed: cfgFailed } = useShopConfigState()
  const cfg = fresh ? anyCfg : null
  const cur = useCurrency()
  const { fresh: ratesFresh, failed: ratesFailed, retry: retryRates } = useRates()
  // dollars need no exchange rate; pounds and euros need today's, or the total could differ from what the server charges
  const ratesReady = cur === 'USD' || ratesFresh
  const navigate = useNavigate()
  const [addr, setAddr] = useState<Address>(START_ADDRESS)
  const [touched, setTouched] = useState<Partial<Record<keyof Address, boolean>>>({})
  const [method, setMethod] = useState<Method>('standard')
  const [save, setSave] = useState(true)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const prefilled = useRef<string | null>(null) // the account the address was prefilled for
  const edited = useRef(false)
  const uidRef = useRef<string | undefined>(undefined)
  const formRef = useRef<HTMLFormElement>(null)

  // prefill from the saved address, otherwise the last order's address
  useEffect(() => {
    if (!session || authLoading || prefilled.current === session.user.id) return
    // another account signed in (e.g. in another tab): drop the previous person's address before prefilling
    if (prefilled.current) { setAddr(START_ADDRESS); setTouched({}); edited.current = false }
    prefilled.current = session.user.id
    const saved = asAddress(profile?.default_address)
    if (saved?.line1) { setAddr({ ...saved, phone: saved.phone || profile?.phone || '' }); if (!hasChosenCurrency()) followCountry(saved.country); return }
    setAddr((a) => ({ ...a, name: profile?.full_name ?? '', phone: profile?.phone ?? '' }))
    const uid = session.user.id
    supabase.from('orders').select('shipping_address').eq('user_id', uid).not('shipping_address', 'is', null)
      .order('created_at', { ascending: false }).limit(1).maybeSingle()
      .then(({ data }) => {
        // never replace what the customer has typed meanwhile, or fill in another account's address
        const a = asAddress(data?.shipping_address)
        if (a?.line1 && !edited.current && uidRef.current === uid) setAddr(a)
      })
  }, [session, profile, authLoading])
  useEffect(() => { uidRef.current = session?.user.id }, [session])
  // back on this page = any Stripe checkout started earlier was abandoned: its marker must not clear the basket later
  useEffect(() => { try { localStorage.removeItem(PAYING_KEY) } catch { /* storage blocked */ } }, [])

  // delivery is priced by the country it goes to and the number of items (same rule as the server)
  const parcelItems = rows.reduce((n, r) => n + r.quantity, 0)
  const priceFor = (m: Method) => (cfg ? shippingCost(cfg, addr.country, parcelItems, m) : null)
  const shipping = priceFor(method)
  const noDelivery = !!cfg && shipping == null
  const zone = cfg ? zoneOf(cfg, addr.country) : undefined
  // every amount below is in the shown currency, each price converted to the cent once (the server does the same)
  const shippingLocal = shipping == null ? null : toLocal(shipping)
  const total = round2(subtotal + (shippingLocal ?? 0))
  const errors = useMemo(() => {
    const e: Partial<Record<keyof Address, string>> = {}
    for (const k of REQUIRED) if (!addr[k].trim()) e[k] = 'Required'
    if (addr.postal_code && !/^[A-Za-z0-9][A-Za-z0-9 -]{1,10}$/.test(addr.postal_code.trim())) e.postal_code = 'Check your postcode'
    if (STATE_CODE.includes(addr.country) && !/^[A-Za-z]{2,3}$/.test(addr.state.trim())) e.state = 'Use the short code, e.g. CA or NSW'
    if (addr.phone && !/^[+()\d\s-]{6,20}$/.test(addr.phone.trim())) e.phone = 'Check your phone number'
    return e
  }, [addr])

  const set = (k: keyof Address) => (e: { target: { value: string } }) => { edited.current = true; setAddr((a) => ({ ...a, [k]: e.target.value })) }
  const blur = (k: keyof Address) => () => setTouched((t) => ({ ...t, [k]: true }))
  const err = (k: keyof Address) => (touched[k] ? errors[k] : undefined)

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    setError(null)
    if (Object.keys(errors).length) {
      setTouched(Object.fromEntries(Object.keys(addr).map((k) => [k, true])))
      const first = (Object.keys(errors) as (keyof Address)[])[0]
      formRef.current?.querySelector<HTMLElement>(`[name="${first}"]`)?.focus()
      return
    }
    if (!cfg || noDelivery || !ratesReady) return
    // the total and its currency are taken together, now: a currency switch while saving the address can't mix them
    const payCur = cur, payTotal = total
    setBusy(true)
    const clean = Object.fromEntries(Object.entries(addr).map(([k, v]) => [k, v.trim()])) as Address
    if (save && !profileFailed) {
      const { error: saveErr } = await supabase.from('profiles').update({ default_address: clean as unknown as Json, phone: clean.phone || null }).eq('id', session!.user.id)
      if (saveErr) { setBusy(false); return setError('We couldn’t save your default address. Untick “Save as my default address” to continue, or try again.') }
      void refreshProfile()
    }
    const items = rows.map(({ product_id, color, size, quantity }) => ({ product_id, color, size, quantity }))

    if (cfg.checkout_mode === 'test') {
      const { data, error } = await supabase.rpc('place_test_order', { p_items: items as unknown as Json, p_address: clean as unknown as Json, p_shipping_method: method })
      if (error || !data) { setBusy(false); return setError(error?.message ?? 'Could not place your order.') }
      clear()
      navigate(`/checkout/success?order=${data}`, { replace: true })
      return
    }
    track('InitiateCheckout', { content_ids: rows.map((r) => r.product_id), content_type: 'product', num_items: rows.reduce((n, r) => n + r.quantity, 0), value: payTotal, currency: payCur })
    // the server converts the prices itself and refuses if its total is not the one on this page (409 price_changed)
    const { data, error } = await supabase.functions.invoke<{ url: string }>('create-checkout-session', { body: { items, address: clean, shipping_method: method, currency: payCur, expected_total: payTotal } })
    if (error || !data?.url) {
      const body = error ? await functionErrorBody(error) : null
      if (body?.code === 'price_changed') void refreshPrices() // new product prices and rates: the page then shows the new total
      setBusy(false)
      return setError(body?.error ?? (error instanceof Error ? error.message : null) ?? 'Could not start checkout.')
    }
    // only ever leave the site for Stripe's hosted checkout
    if (!/^https:\/\/checkout\.stripe\.com\//.test(data.url)) { setBusy(false); return setError('Unexpected checkout address.') }
    try { localStorage.setItem(PAYING_KEY, JSON.stringify({ at: Date.now(), lines: items } satisfies Paying)) } catch { /* storage blocked: basket is then kept after payment */ }
    window.location.assign(data.url)
  }

  if (!rows.length && !busy && catalog === 'loading') return <Spinner label="Loading your basket" />
  if (!rows.length && !busy && catalog === 'error') return (
    <div className="container-x py-10"><Steps at={0} /><Empty title="We couldn’t load your basket"><p>Your items are still saved. Check your connection and reload the page.</p><button type="button" onClick={() => window.location.reload()} className="btn-primary mt-4">Reload</button></Empty></div>
  )
  if (!rows.length && !busy) {
    return (
      <div className="container-x py-10">
        <Steps at={0} />
        <Empty title="Your basket is empty"><p>Add something you love and come back here to check out.</p><Link to="/shop" className="btn-primary mt-4">Start shopping</Link></Empty>
      </div>
    )
  }

  const summary = (
    <aside className="lg:sticky lg:top-24" aria-label="Order summary">
      <div className="card p-5">
        <div className="mb-1 flex items-center justify-between">
          <h2 className="text-lg">Order summary</h2>
          <button type="button" onClick={() => setOpen(true)} className="text-[13px] font-medium text-orange-2 underline underline-offset-2">Edit basket</button>
        </div>
        <ul className="divide-y divide-line">
          {rows.map((r) => {
            const img = productImage(r.product, r.color, r.size)
            return (
              <li key={r.key} className="flex items-center gap-3 py-3">
                <span className="relative size-16 shrink-0 rounded-lg border border-line bg-paper">
                  {img && <Pic src={img} w={64} className="size-full rounded-lg object-cover" />}
                  <span className="absolute -top-2 -right-2 grid size-5 place-items-center rounded-full bg-olive text-[10px] font-semibold text-white">{r.quantity}</span>
                </span>
                <span className="min-w-0 flex-1"><span className="block truncate text-sm font-medium">{r.product.title}</span><span className="text-xs text-muted">{[r.color, r.size].filter(Boolean).join(' · ')}</span></span>
                <span className="text-sm font-semibold">{formatLine(r.price, r.quantity)}</span>
              </li>
            )
          })}
        </ul>
        <dl className="space-y-2 border-t border-line pt-4 text-sm">
          <div className="flex justify-between"><dt className="text-muted">Subtotal</dt><dd>{money(subtotal)}</dd></div>
          <div className="flex justify-between gap-3"><dt className="text-muted">Delivery ({method}{zone ? `, ${zone.name}` : ''})</dt><dd>{shippingLocal == null ? '–' : money(shippingLocal)}</dd></div>
          <div className="flex items-baseline justify-between border-t border-line pt-3 text-olive"><dt className="text-base font-semibold">Total</dt><dd className="font-display text-3xl leading-none font-bold tabular-nums" aria-label={`Total ${money(total)}`}>{money(total)}</dd></div>
        </dl>
      </div>
      <ul className="mt-4 space-y-2 px-1 text-[13px] text-muted">
        <li className="flex items-center gap-2"><ShieldCheck className="size-4 text-olive" aria-hidden /> Secure, encrypted checkout by Stripe</li>
        <li className="flex items-start gap-2"><PackageCheck className="mt-0.5 size-4 shrink-0 text-olive" aria-hidden /> <span>Every item is a <strong className="font-semibold text-ink/80">Gelato</strong> print-on-demand product. Your order is placed with Gelato, who print and ship it. We don’t make the products ourselves.</span></li>
        {cfg?.checkout_mode === 'live' && cfg.cancel_minutes > 0 && <li className="flex items-start gap-2"><Clock className="mt-0.5 size-4 shrink-0 text-olive" aria-hidden /> <span>Changed your mind? Cancel for a full refund within {holdText(cfg.cancel_minutes)} of paying, before it is placed with Gelato.</span></li>}
        <li className="flex items-center gap-2"><Mail className="size-4 text-olive" aria-hidden /> Questions? <Link to="/contact" className="underline">Contact us</Link></li>
      </ul>
    </aside>
  )

  return (
    <div className="container-x py-6 sm:py-8">
      <Link to="/shop" className="mb-4 inline-flex items-center gap-1 text-[13px] font-medium text-olive hover:text-orange-2"><ChevronLeft className="size-4" aria-hidden /> Continue shopping</Link>
      <h1 className="mb-4 text-3xl sm:text-4xl">Checkout</h1>
      <Steps at={1} />
      {cfg?.checkout_mode === 'test' && (
        <div className="mb-6"><Alert tone="info"><strong>Preview mode.</strong> Card payments aren’t switched on yet, so orders placed here are test orders. No money is taken and nothing is sent to print. Test orders are recorded in US dollars.</Alert></div>
      )}

      <div className="grid grid-cols-1 gap-8 lg:grid-cols-[minmax(0,1fr)_400px] lg:gap-12">
        <div className="order-2 lg:order-1">
          {authLoading ? <Spinner /> : !session ? (
            <div className="card p-6 sm:p-8">
              <p className="script text-2xl">Almost there</p>
              <h2 className="text-2xl">Sign in to check out</h2>
              <p className="mt-2 text-muted">An account lets you track your order from the print room to your door, and saves your address for next time. It takes under a minute.</p>
              <div className="mt-6 flex flex-wrap gap-3">
                <Link to="/login?next=/checkout" className="btn-primary">Sign in</Link>
                <Link to="/login?next=/checkout&mode=signup" className="btn-ghost">Create an account</Link>
              </div>
            </div>
          ) : (
            <form ref={formRef} onSubmit={submit} noValidate className="space-y-6">
              <fieldset disabled={busy} className="contents space-y-6">
              <section className="card p-5 sm:p-6" aria-labelledby="h-contact">
                <h2 id="h-contact" className="mb-4 flex items-center gap-2 text-lg"><span className="grid size-7 place-items-center rounded-full bg-olive font-sans text-xs text-white">1</span> Contact</h2>
                <div className="grid gap-4 sm:grid-cols-2">
                  <Field label="Email" hint="Your receipt and updates go here."><input className="input bg-cream-2/60" value={session.user.email ?? ''} readOnly /></Field>
                  <Field label="Phone" optional hint="Only used by the courier if needed." error={err('phone')}>
                    <input name="phone" className="input" type="tel" autoComplete="tel" maxLength={20} value={addr.phone} onChange={set('phone')} onBlur={blur('phone')} aria-invalid={!!err('phone')} />
                  </Field>
                </div>
              </section>

              <section className="card p-5 sm:p-6" aria-labelledby="h-ship">
                <h2 id="h-ship" className="mb-4 flex items-center gap-2 text-lg"><span className="grid size-7 place-items-center rounded-full bg-olive font-sans text-xs text-white">2</span> Shipping address</h2>
                <div className="grid gap-4 sm:grid-cols-2">
                  <div className="sm:col-span-2"><Field label="Full name" error={err('name')}><input name="name" className="input" autoComplete="name" maxLength={120} value={addr.name} onChange={set('name')} onBlur={blur('name')} aria-invalid={!!err('name')} /></Field></div>
                  <div className="sm:col-span-2"><Field label="Country" error={err('country')}>
                    <select name="country" className="input" autoComplete="country" value={addr.country} onChange={(e) => { set('country')(e); followCountry(e.target.value) }}>{COUNTRIES.map(([c, n]) => <option key={c} value={c}>{n}</option>)}</select>
                  </Field></div>
                  <div className="sm:col-span-2"><Field label="Address" error={err('line1')}><input name="line1" className="input" autoComplete="address-line1" maxLength={120} placeholder="Street and house number" value={addr.line1} onChange={set('line1')} onBlur={blur('line1')} aria-invalid={!!err('line1')} /></Field></div>
                  <div className="sm:col-span-2"><Field label="Apartment, suite, etc." optional><input name="line2" className="input" autoComplete="address-line2" maxLength={120} value={addr.line2} onChange={set('line2')} /></Field></div>
                  <Field label="City" error={err('city')}><input name="city" className="input" autoComplete="address-level2" maxLength={80} value={addr.city} onChange={set('city')} onBlur={blur('city')} aria-invalid={!!err('city')} /></Field>
                  <Field label={STATE_CODE.includes(addr.country) ? 'State' : 'County / region'} optional={!STATE_CODE.includes(addr.country)} error={err('state')}><input name="state" className="input" autoComplete="address-level1" maxLength={80} value={addr.state} onChange={set('state')} onBlur={blur('state')} aria-invalid={!!err('state')} /></Field>
                  <Field label={addr.country === 'US' ? 'ZIP code' : 'Postcode'} error={err('postal_code')}><input name="postal_code" className="input" autoComplete="postal-code" maxLength={12} value={addr.postal_code} onChange={set('postal_code')} onBlur={blur('postal_code')} aria-invalid={!!err('postal_code')} /></Field>
                </div>
                <label className="mt-4 flex items-center gap-2.5 text-sm"><input type="checkbox" checked={save} onChange={(e) => setSave(e.target.checked)} className="size-4 accent-orange" /> Save as my default address</label>
              </section>

              <section className="card p-5 sm:p-6" aria-labelledby="h-del">
                <h2 id="h-del" className="mb-4 flex items-center gap-2 text-lg"><span className="grid size-7 place-items-center rounded-full bg-olive font-sans text-xs text-white">3</span> Delivery{zone && <span className="ml-auto font-sans text-[13px] font-normal text-muted">to {zone.name}{parcelItems > 1 && zone.extra > 0 ? ` · includes ${formatMoney(zone.extra)} for each extra item` : ''}</span>}</h2>
                <div className="grid gap-3 sm:grid-cols-2" role="radiogroup" aria-labelledby="h-del">
                  {(['standard', 'express'] as Method[]).map((m) => {
                    const cost = priceFor(m)
                    return (
                      <label key={m} className={`relative flex cursor-pointer gap-3 rounded-xl border-2 p-4 transition ${method === m ? 'border-orange bg-orange-soft/40' : 'border-line bg-paper hover:border-sand'}`}>
                        <input type="radio" name="method" value={m} checked={method === m} onChange={() => setMethod(m)} className="mt-1 size-4 accent-orange" />
                        <span className="flex-1">
                          <span className="flex justify-between font-semibold text-olive"><span>{m === 'standard' ? 'Standard' : 'Express'}</span><span>{cost == null ? '–' : money(toLocal(cost))}</span></span>
                          <span className="mt-0.5 block text-[13px] text-muted"><Truck className="mr-1 inline size-3.5" aria-hidden />Arrives {deliveryWindow(m)}</span>
                        </span>
                      </label>
                    )
                  })}
                </div>
              </section>

              <section className="card p-5 sm:p-6" aria-labelledby="h-pay">
                <h2 id="h-pay" className="mb-4 flex items-center gap-2 text-lg"><span className="grid size-7 place-items-center rounded-full bg-olive font-sans text-xs text-white">4</span> Payment</h2>
                {cfg?.checkout_mode === 'test' ? (
                  <div className="rounded-xl border border-dashed border-yolk/60 bg-[#fffaeb] p-4">
                    <p className="flex items-center gap-2 font-semibold text-olive"><FlaskConical className="size-4" aria-hidden /> Test payment</p>
                    <p className="mt-1 text-sm text-ink/75">No card needed. Your order is saved as a test order so you can follow it in your account. Once Stripe is connected, this step becomes a secure card payment.</p>
                  </div>
                ) : (
                  <div className="rounded-xl border border-line bg-cream-2/50 p-4">
                    <p className="flex items-center gap-2 font-semibold text-olive"><CreditCard className="size-4" aria-hidden /> Card, Apple Pay or Google Pay</p>
                    <p className="mt-1 text-sm text-ink/75">You’ll pay <strong>{money(total)}</strong> on Stripe’s secure page and come straight back here. We never see your card details.</p>
                    {cfg && cfg.cancel_minutes > 0 && <p className="mt-2 flex items-start gap-2 text-sm text-ink/75"><Clock className="mt-0.5 size-4 shrink-0 text-olive" aria-hidden /><span>After you pay we hold your order for <strong>{holdText(cfg.cancel_minutes)}</strong>. You can cancel it for a full refund until then. After that it is placed with <strong>Gelato</strong>, our print-on-demand partner, who print and ship it. You will see the exact time on your order.</span></p>}
                  </div>
                )}
                <div className="mt-3 flex gap-1.5" aria-hidden>{['VISA', 'MC', 'AMEX', 'Pay', 'G Pay'].map((c) => <span key={c} className="rounded border border-sand bg-paper px-1.5 py-0.5 text-[10px] font-bold text-olive">{c}</span>)}</div>
              </section>

              {noDelivery && <Alert>Sorry, we don’t deliver to {countryName(addr.country)} yet. Please choose another country.</Alert>}
              {error && <Alert>{error}</Alert>}
              <button className="btn-primary w-full text-sm" disabled={busy || !cfg || noDelivery || !ratesReady}>
                <Lock className="size-4" aria-hidden />
                {busy ? 'Placing your order…' : cfg?.checkout_mode === 'live' ? `Continue to secure payment · ${money(total)}` : `Place test order · ${money(total)}`}
              </button>
              {!cfg && <p className="mt-2 text-center text-[13px] text-muted" role="status">{cfgFailed ? 'We couldn’t load delivery prices. Please refresh the page.' : 'Loading delivery prices…'}</p>}
              {cfg && !ratesReady && (ratesFailed
                ? <p className="mt-2 text-center text-[13px] text-muted" role="status">We couldn’t get today’s exchange rate. <button type="button" onClick={retryRates} className="font-medium text-orange-2 underline underline-offset-2">Try again</button></p>
                : <p className="mt-2 text-center text-[13px] text-muted" role="status">Getting today’s exchange rate…</p>)}
              <p className="text-center text-xs text-muted">By placing your order you agree to our <Link to="/terms" className="underline">Terms</Link> and <Link to="/privacy-policy" className="underline">Privacy Policy</Link>.</p>
              </fieldset>
            </form>
          )}
        </div>
        <div className="order-1 lg:order-2">{summary}</div>
      </div>
    </div>
  )
}

type Order = Tables<'orders'>
export function CheckoutSuccess() {
  useTitle('Thank you!')
  const [params] = useSearchParams()
  const id = params.get('order')
  const { removeBought } = useCart()
  const [order, setOrder] = useState<Order | null | undefined>(id ? undefined : null)

  // empty the basket once, for the Stripe checkout this browser just started and only after payment is confirmed;
  // reopening an old confirmation link never clears it (the test path clears before navigating here)
  const confirmed = !!order && order.status !== 'pending'
  useEffect(() => {
    if (!confirmed) return
    try {
      const paying = readPaying()
      // only the checkout this browser just started (an older order's confirmation never touches the basket),
      // and only the items that were paid for (something added in another tab meanwhile stays)
      if (paying && new Date(order.created_at).getTime() >= paying.at - 5 * 60_000) {
        localStorage.removeItem(PAYING_KEY); removeBought(paying.lines)
        track('Purchase', { value: Number(order.total_amount), currency: order.currency.toUpperCase(), content_type: 'product' }, order.id) // once, in the browser that paid
      }
    } catch { /* storage blocked */ }
  }, [confirmed, removeBought, order])
  // fetch again without blanking the page (after a cancel, or while an order is being placed with Gelato)
  const reload = useCallback(() => {
    if (!id) return
    supabase.from('orders').select('*').eq('id', id).maybeSingle().then(({ data, error }) => {
      if (!error && data) setOrder((prev) => (prev && prev.id === data.id ? (data as Order) : prev))
    })
  }, [id])
  useEffect(() => {
    if (!id || !/^[0-9a-f-]{36}$/i.test(id)) { setOrder(null); return }
    setOrder(undefined)
    let tries = 0, active = true
    // after Stripe the webhook may land a moment after the redirect, so poll briefly
    const load = () => supabase.from('orders').select('*').eq('id', id).maybeSingle().then(({ data }) => {
      if (!active) return
      if (data?.status === 'pending' && tries++ < 12) { setTimeout(load, 1500); return }
      setOrder(data as Order | null)
    })
    load()
    return () => { active = false }
  }, [id])

  if (order === undefined || (order && order.id !== id)) return <Spinner label="Confirming your order" />
  // pending = Stripe hasn't confirmed the payment yet; no order = we couldn't load it
  if (!order || order.status === 'pending') return (
    <div className="container-x py-8">
      <Steps at={3} />
      <div className="card mx-auto max-w-xl p-8 text-center">
        <Clock className="mx-auto size-12 text-orange-2" aria-hidden />
        <h1 className="mt-3 text-2xl">{order ? 'Confirming your payment' : 'We couldn’t find this order'}</h1>
        <p className="mt-2 text-muted">{order
          ? 'Stripe hasn’t confirmed your payment yet. This usually takes a minute. Check your orders shortly; if the payment didn’t go through, you haven’t been charged.'
          : 'If you just paid, your order will appear in your account in a few minutes.'}</p>
        <div className="mt-6 flex flex-wrap justify-center gap-3">
          <Link to="/orders" className="btn-primary">My orders</Link>
          <Link to="/shop" className="btn-ghost">Continue shopping</Link>
        </div>
      </div>
    </div>
  )
  if (order.status === 'cancelled' || order.status === 'refunded') return (
    <div className="container-x py-8">
      <div className="card mx-auto max-w-xl p-8 text-center">
        <h1 className="text-2xl">This order was {order.status}</h1>
        <p className="mt-2 text-muted">Order {orderNumber(order.id)} is no longer active. You can see its details in your orders.</p>
        <div className="mt-4 text-left"><CancelWindow order={order} onChanged={reload} /></div>
        <div className="mt-6 flex flex-wrap justify-center gap-3"><Link to={`/orders/${order.id}`} className="btn-primary">View order</Link><Link to="/shop" className="btn-ghost">Continue shopping</Link></div>
      </div>
    </div>
  )
  const items = asItems(order.items)
  const name = asAddress(order.shipping_address)?.name.split(' ')[0]
  return (
    <div className="container-x py-8">
      <Steps at={3} />
      <div className="mx-auto max-w-3xl">
        <div className="card overflow-hidden">
          <div className="bg-cream-2 px-6 py-8 text-center sm:px-10">
            <CheckCircle2 className="mx-auto size-14 animate-pop text-leaf" aria-hidden />
            <p className="script mt-3 text-2xl">Thank you{name ? `, ${name}` : ''}!</p>
            <h1 className="text-3xl">Your order is in the nest</h1>
            {order && <p className="mt-2 text-muted">Order <strong className="text-olive select-all">{orderNumber(order.id)}</strong> · You can follow it any time from your account.</p>}
            {order?.is_test && <p className="mt-3"><TestBadge /> <span className="ml-1 text-xs text-muted">No payment was taken.</span></p>}
          </div>
          {order ? (
            <div className="space-y-6 p-6 sm:p-8">
              <OrderProgress status={order.status} />
              <CancelWindow order={order} onChanged={reload} />
              <div className="rounded-xl bg-orange-soft/50 p-4 text-sm"><Truck className="mr-2 inline size-4 text-orange-2" aria-hidden />Estimated delivery <strong>{deliveryWindow(order.shipping_method === 'express' ? 'express' : 'standard', new Date(order.created_at))}</strong></div>
              <p className="text-[13px] text-muted">Your items are <strong className="font-semibold text-ink/80">Gelato print-on-demand products</strong>: Gelato makes them and ships them to you.</p>
              <div className="grid grid-cols-1 gap-6 sm:grid-cols-[minmax(0,1fr)_220px]">
                <ul className="divide-y divide-line">{items.map((it, i) => <ItemRow key={i} it={it} currency={order.currency} />)}</ul>
                <div className="space-y-4">
                  <div><p className="label-caps mb-1">Shipping to</p><AddressBlock value={order.shipping_address} /></div>
                  <dl className="space-y-1 border-t border-line pt-3 text-sm">
                    <div className="flex justify-between"><dt className="text-muted">Subtotal</dt><dd>{formatOrder(order.subtotal, order.currency)}</dd></div>
                    <div className="flex justify-between"><dt className="text-muted">Delivery</dt><dd>{Number(order.shipping_amount) ? formatOrder(order.shipping_amount, order.currency) : 'Free'}</dd></div>
                    <div className="flex justify-between font-semibold text-olive"><dt>Total</dt><dd>{formatOrder(order.total_amount, order.currency)}</dd></div>
                  </dl>
                </div>
              </div>
            </div>
          ) : <p className="p-8 text-center text-muted">Your payment went through. Your order will appear in your account in a moment.</p>}
          <div className="flex flex-wrap justify-center gap-3 border-t border-line p-6">
            <Link to={order ? `/orders/${order.id}` : '/orders'} className="btn-primary">Track my order</Link>
            <Link to="/shop" className="btn-ghost">Continue shopping</Link>
          </div>
        </div>
      </div>
    </div>
  )
}
