import { ArrowLeft, ArrowRight, ArrowUpRight, Check, ChevronDown, Heart, Menu, Search, ShoppingBag, User, X } from 'lucide-react'
import { useCallback, useDeferredValue, useEffect, useMemo, useRef, useState, type FormEvent } from 'react'
import { Link, Outlet, useLocation, useNavigate } from 'react-router'
import { useAuth } from '../context/auth'
import { useCart } from '../context/cart'
import { useWishlist } from '../context/wishlist'
import { availableCurrencies, setCurrency, useCurrency, type Currency } from '../lib/currency'
import { categoryLink, cheapestDelivery, formatMoney, lookColor, matchVariant, priceLabel, productImage, searchFor, showUnisex, wantedColors } from '../lib/shop'
import { adConsent, setAdConsent, track } from '../lib/pixel'
import { SiteImg } from '../lib/siteImages'
import { supabase } from '../lib/supabase'
import { useProducts, useRates, useShopConfig } from '../lib/useProducts'
import { CartDrawer } from './CartDrawer'
import { Pic, Toaster, useOverlay, overlayOpen } from './ui'

const YEAR = new Date().getFullYear()
export const MAIN_SITE = 'https://littlechicknest.com'

type NavItem = { to: string; label: string; match: (path: string, cat: string | null) => boolean }
const NAV: NavItem[] = [
  { to: '/', label: 'Shop', match: (p) => p === '/' },
  { to: '/shop?category=Men', label: "Men's", match: (p, c) => p === '/shop' && c === 'Men' },
  { to: '/shop?category=Women', label: "Women's", match: (p, c) => p === '/shop' && c === 'Women' },
  { to: '/shop?category=Kids', label: "Kids'", match: (p, c) => p === '/shop' && c === 'Kids' },
  { to: '/shop?category=Accessories', label: 'Accessories', match: (p, c) => p === '/shop' && c === 'Accessories' },
  { to: '/shop', label: 'Shop all', match: (p, c) => p === '/shop' && !c },
]
const NAV_2: NavItem[] = [
  { to: '/orders', label: 'Track my order', match: (p) => p.startsWith('/orders') },
  { to: '/faq', label: 'Help & FAQ', match: (p) => p === '/faq' },
  { to: '/contact', label: 'Contact us', match: (p) => p === '/contact' },
  { to: '/about', label: 'Our story', match: (p) => p === '/about' },
]

export const Logo = ({ className = 'h-14' }: { className?: string }) => (
  <SiteImg slot="logo" alt="Little Chick Nest" width={480} height={390} className={`${className} w-auto`} />
)

function useNavState() {
  const { pathname, search } = useLocation()
  return { pathname, cat: new URLSearchParams(search).get('category') }
}

function NavList({ items, onPick }: { items: NavItem[]; onPick?: () => void }) {
  const { pathname, cat } = useNavState()
  return (
    <ul className="space-y-1">
      {items.map((n) => {
        const active = n.match(pathname, cat)
        return (
          <li key={n.label}>
            <Link to={n.to} onClick={onPick} aria-current={active ? 'page' : undefined}
              className={`block rounded-md px-4 py-2.5 text-[13px] font-semibold tracking-wide uppercase transition-colors ${active ? 'bg-orange text-white shadow-[0_6px_14px_-6px_rgb(252_91_19/0.6)]' : 'text-ink hover:bg-orange-soft hover:text-orange-2'}`}>
              {n.label}
            </Link>
          </li>
        )
      })}
    </ul>
  )
}

/** Desktop horizontal nav bar under the header row. */
function DesktopNav() {
  const { pathname, cat } = useNavState()
  const link = (n: NavItem, small = false) => {
    const active = n.match(pathname, cat)
    return (
      <li key={n.label}>
        <Link to={n.to} aria-current={active ? 'page' : undefined}
          className={`block rounded-md px-3 py-2 font-semibold tracking-wide uppercase transition-colors ${small ? 'text-[12px]' : 'text-[13px]'} ${active ? 'bg-orange text-white' : small ? 'text-muted hover:text-orange-2' : 'text-ink hover:bg-orange-soft hover:text-orange-2'}`}>
          {n.label}
        </Link>
      </li>
    )
  }
  return (
    <nav aria-label="Shop" className="hidden border-t border-line lg:block">
      <div className="container-x flex items-center justify-between gap-4 py-1.5">
        <ul className="flex items-center gap-1">{NAV.map((n) => link(n))}</ul>
        <ul className="flex items-center gap-1">{NAV_2.map((n) => link(n, true))}</ul>
      </div>
    </nav>
  )
}

function MobileMenu({ open, onClose }: { open: boolean; onClose: () => void }) {
  const ref = useOverlay(open, onClose)
  const { session } = useAuth()
  // the menu only exists below the desktop breakpoint: close it (and release the scroll lock) when the window grows
  useEffect(() => {
    if (!open) return
    const mq = window.matchMedia('(min-width: 1024px)')
    const on = () => { if (mq.matches) onClose() }
    on()
    mq.addEventListener('change', on)
    return () => mq.removeEventListener('change', on)
  }, [open, onClose])
  if (!open) return null
  return (
    <div className="fixed inset-0 z-[60] lg:hidden" role="dialog" aria-modal="true" aria-label="Menu">
      <button type="button" tabIndex={-1} aria-label="Close menu" className="absolute inset-0 animate-fade-in bg-olive/40" onClick={onClose} />
      <div ref={(el) => { ref.current = el }} className="absolute inset-y-0 left-0 flex w-[86%] max-w-xs animate-slide-in-left flex-col overflow-y-auto bg-cream-2 px-4 pt-4 pb-6 shadow-2xl">
        <div className="mb-4 flex items-center justify-between">
          <a href={`${MAIN_SITE}/`} aria-label="Little Chick Nest home page"><Logo className="h-14" /></a>
          <button type="button" onClick={onClose} className="rounded-full p-2 text-olive hover:bg-white" aria-label="Close menu"><X className="size-6" aria-hidden /></button>
        </div>
        <nav aria-label="Shop"><NavList items={NAV} onPick={onClose} /><div className="my-3 border-t border-sand" /><NavList items={NAV_2} onPick={onClose} /></nav>
        <div className="mt-auto space-y-2 pt-6">
          <Link to={session ? '/account' : '/login'} onClick={onClose} className="btn-dark w-full"><User className="size-4" aria-hidden /> {session ? 'My account' : 'Sign in'}</Link>
          <a href={`${MAIN_SITE}/`} className="btn-ghost w-full"><ArrowLeft className="size-4" aria-hidden /> Back to Little Chick Nest home</a>
        </div>
      </div>
    </div>
  )
}

const POPULAR = ['Hoodie', 'Cap', 'Mug', 'Gift', 'Kids']
function SearchDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const ref = useOverlay(open, onClose)
  useCurrency()
  const [q, setQ] = useState('')
  const query = useDeferredValue(q.trim().toLowerCase())
  const { products, error: catalogError } = useProducts()
  const navigate = useNavigate()
  const search = useMemo(() => searchFor(query), [query])
  const unisex = showUnisex(useShopConfig())
  const results = useMemo(() => !query ? [] : (products ?? []).filter(search.test).slice(0, 6), [products, query, search])

  if (!open) return null
  const submit = (e: FormEvent) => { e.preventDefault(); onClose(); navigate(`/shop?q=${encodeURIComponent(q.trim())}`) }
  return (
    <div className="fixed inset-0 z-[70]" role="dialog" aria-modal="true" aria-label="Search the shop">
      <button type="button" tabIndex={-1} aria-label="Close search" className="absolute inset-0 animate-fade-in bg-olive/40 backdrop-blur-[2px]" onClick={onClose} />
      <div ref={(el) => { ref.current = el }} className="relative mx-auto mt-0 w-full max-w-2xl animate-fade-up bg-paper p-4 shadow-2xl sm:mt-20 sm:rounded-2xl sm:p-5">
        <form onSubmit={submit} className="flex items-center gap-3 border-b border-line pb-3">
          <Search className="size-5 shrink-0 text-muted" aria-hidden />
          <label htmlFor="site-search" className="sr-only">Search products</label>
          <input id="site-search" data-autofocus type="search" value={q} onChange={(e) => setQ(e.target.value)} maxLength={80} autoComplete="off"
            placeholder="Search hoodies, caps, mugs…" className="min-h-11 flex-1 rounded-md bg-transparent px-1 text-lg placeholder:text-muted/60 focus-visible:outline-2 focus-visible:outline-orange" />
          <button type="button" onClick={onClose} className="rounded-md px-2 py-1 text-xs font-semibold text-muted uppercase hover:bg-cream">Esc</button>
        </form>
        {query && catalogError ? <p className="py-8 text-center text-muted">We couldn’t load the shop right now. Please refresh the page.</p>
        : query && !products ? <p className="py-8 text-center text-muted" role="status">Searching…</p>
        : !query ? (
          <div className="pt-4">
            <p className="label-caps mb-2">Popular</p>
            <div className="flex flex-wrap gap-2">
              {POPULAR.map((t) => <button key={t} type="button" onClick={() => setQ(t)} className="rounded-full border border-sand px-3.5 py-1.5 text-sm hover:border-orange hover:text-orange-2">{t}</button>)}
            </div>
          </div>
        ) : results.length ? (
          <ul className="max-h-[60vh] divide-y divide-line overflow-y-auto pt-2">
            {results.map((p) => {
              const look = search.look && p.category === 'Unisex' ? search.look : undefined
              const found = matchVariant(p, wantedColors([], query))?.color
              const color = look && !p.variants.find((v) => v.color === found)?.[look]?.length ? lookColor(p, look) ?? found : found
              const img = productImage(p, color, null, look)
              const to = new URLSearchParams({ ...(color && { color }), ...(look && { look }) }).toString()
              return (
                <li key={p.id}>
                  <Link to={`/product/${p.id}${to ? `?${to}` : ''}`} onClick={onClose} className="flex items-center gap-4 rounded-lg px-2 py-2.5 hover:bg-cream">
                    <span className="size-14 shrink-0 overflow-hidden rounded-md bg-cream-2">{img && <Pic src={img} w={56} loading="eager" className="size-full object-cover" />}</span>
                    <span className="min-w-0 flex-1"><span className="block truncate font-medium">{p.title}</span><span className="text-xs text-muted">{categoryLink(p.category, unisex, look).label}</span></span>
                    <span className="font-semibold text-olive">{priceLabel(p)}</span>
                  </Link>
                </li>
              )
            })}
            <li className="pt-3"><button type="button" onClick={submit} className="btn-link">See all results for “{q.trim()}” <ArrowRight className="size-3.5" aria-hidden /></button></li>
          </ul>
        ) : <p className="py-8 text-center text-muted">No products match “{q.trim()}”. Try “hoodie” or “mug”.</p>}
      </div>
    </div>
  )
}

const MESSAGES = [
  'Every order helps care for our little flock',
  'Made to order in 2–4 working days, less waste',
]
function AnnouncementBar() {
  const cfg = useShopConfig()
  useCurrency()
  // delivery starts at the cheapest zone set in Admin, in the shopper's currency
  const from = cfg && cheapestDelivery(cfg)
  const messages = from != null ? [`Tracked delivery from ${formatMoney(from)}`, ...MESSAGES] : MESSAGES
  const [n, setI] = useState(0)
  const i = n % messages.length
  useEffect(() => {
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return
    const t = setInterval(() => setI((x) => x + 1), 4000)
    return () => clearInterval(t)
  }, [])
  return (
    <div className="relative bg-olive text-center text-[12px] font-medium tracking-wide text-white/95">
      {/* phones: the way back to the main website lives here (the header has no room for it) */}
      <a href={`${MAIN_SITE}/`} className="absolute inset-y-0 left-0 flex items-center gap-1 pr-3 pl-4 font-semibold text-white underline-offset-2 hover:underline sm:hidden" aria-label="Back to the Little Chick Nest home page"><ArrowLeft className="size-3.5" aria-hidden /> Home</a>
      <p key={i} className="container-x animate-fade-in py-2 max-sm:pl-20">{messages[i]}</p>
    </div>
  )
}

/** $ / £ / € price display (also what is charged). Starts as the shopper's region; only currencies with a known rate are offered. */
const CURRENCY_NAME: Record<Currency, string> = { USD: 'US dollar', GBP: 'British pound', EUR: 'Euro' }
const CURRENCY_SYMBOL: Record<Currency, string> = { USD: '$', GBP: '£', EUR: '€' }
function CurrencySwitch() {
  const cur = useCurrency()
  const { hasRates } = useRates()
  const [open, setOpen] = useState(false)
  const box = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!open) return
    const away = (e: MouseEvent) => { if (!box.current?.contains(e.target as Node)) setOpen(false) }
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false) }
    document.addEventListener('mousedown', away); document.addEventListener('keydown', esc)
    return () => { document.removeEventListener('mousedown', away); document.removeEventListener('keydown', esc) }
  }, [open])
  if (!hasRates) return null
  return (
    <div ref={box} className="relative">
      <button type="button" onClick={() => setOpen((o) => !o)} aria-haspopup="listbox" aria-expanded={open} aria-label={`Prices shown in ${CURRENCY_NAME[cur]}. Change currency`}
        className="flex h-11 items-center gap-1.5 rounded-full px-3 text-sm font-semibold text-olive hover:bg-orange-soft focus-visible:outline-2 focus-visible:outline-orange">
        <span className="grid size-6 place-items-center rounded-full bg-olive text-[13px] text-white">{CURRENCY_SYMBOL[cur]}</span>
        {cur}
        <ChevronDown className={`size-4 transition-transform ${open ? 'rotate-180' : ''}`} aria-hidden />
      </button>
      {open && (
        <ul role="listbox" aria-label="Currency" className="absolute right-0 z-50 mt-2 w-56 overflow-hidden rounded-xl border border-line bg-paper p-1 shadow-[var(--shadow-lift)]">
          {availableCurrencies().map((c) => (
            <li key={c} role="option" aria-selected={c === cur}>
              <button type="button" onClick={() => { setCurrency(c); setOpen(false) }}
                className={`flex w-full items-center gap-3 rounded-lg px-3 py-2.5 text-left text-sm hover:bg-orange-soft ${c === cur ? 'bg-cream-2 font-semibold' : ''}`}>
                <span className="grid size-8 place-items-center rounded-full bg-olive text-base text-white">{CURRENCY_SYMBOL[c]}</span>
                <span className="flex-1"><span className="block text-olive">{c}</span><span className="block text-xs text-muted">{CURRENCY_NAME[c]}</span></span>
                {c === cur && <Check className="size-4 text-orange-2" aria-hidden />}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

function TopBar({ onMenu, onSearch }: { onMenu: () => void; onSearch: () => void }) {
  const { session, profile } = useAuth()
  const { count, setOpen: openCart } = useCart()
  const { ids } = useWishlist()
  const first = profile?.full_name?.split(' ')[0]
  const iconBtn = 'relative grid size-11 place-items-center rounded-full text-olive transition-colors hover:bg-orange-soft hover:text-orange-2'
  return (
    <header className="sticky top-0 z-40 border-b border-line bg-cream/90 backdrop-blur-md">
      <div className="container-x flex h-16 items-center gap-2 lg:h-[76px] lg:gap-6">
        <button type="button" onClick={onMenu} className={`${iconBtn} -ml-2 lg:hidden`} aria-label="Open menu"><Menu className="size-6" aria-hidden /></button>
        {/* the logo always goes to the main website's home page (client request); "Shop" goes to the shop's home */}
        <div className="flex shrink-0 items-center gap-3">
          <a href={`${MAIN_SITE}/`} aria-label="Little Chick Nest home page"><Logo className="h-12 lg:h-16" /></a>
          <Link to="/" className="script hidden text-2xl lg:block" aria-label="Shop home">Shop</Link>
        </div>
        {/* back to the main website (same tab: it is the same site) */}
        <a href={`${MAIN_SITE}/`} className="hidden shrink-0 items-center gap-1.5 rounded-full border sm:inline-flex border-olive/25 bg-paper px-3 py-2 text-[13px] font-semibold text-olive transition hover:border-orange hover:text-orange-2" aria-label="Back to the Little Chick Nest home page">
          <ArrowLeft className="size-4" aria-hidden /> Home
        </a>

        <button type="button" onClick={onSearch} className="mx-auto hidden h-11 w-full max-w-sm items-center gap-3 rounded-full border border-sand bg-paper px-4 text-left text-sm text-muted transition hover:border-olive-3 md:flex">
          <Search className="size-4" aria-hidden /> <span className="flex-1">Search hoodies, caps, mugs…</span>
          <kbd className="rounded border border-sand px-1.5 text-[11px] font-sans">/</kbd>
        </button>

        <div className="ml-auto flex items-center gap-0.5 md:ml-0">
          <CurrencySwitch />
          <button type="button" onClick={onSearch} className={`${iconBtn} md:hidden`} aria-label="Search"><Search className="size-5" aria-hidden /></button>
          <Link to={session ? '/account' : '/login'} className={`${iconBtn} sm:flex sm:w-auto sm:gap-2 sm:rounded-full sm:px-3`} aria-label={session ? 'My account' : 'Sign in'}>
            <User className="size-5" aria-hidden /><span className="hidden text-sm font-medium sm:inline">{session ? (first ? `Hi, ${first}` : 'My account') : 'Sign in'}</span>
          </Link>
          <Link to="/wishlist" className={`${iconBtn} hidden sm:grid`} aria-label={`Wishlist, ${ids.length} saved`}>
            <Heart className="size-5" aria-hidden />
            {ids.length > 0 && <span className="absolute top-1 right-1 grid min-w-[18px] place-items-center rounded-full bg-olive px-1 text-[10px] font-semibold text-white">{ids.length}</span>}
          </Link>
          <button type="button" onClick={() => openCart(true)} className={iconBtn} aria-label={`Basket, ${count} item${count === 1 ? '' : 's'}`}>
            <ShoppingBag className="size-5" aria-hidden />
            {count > 0 && <span key={count} className="absolute top-1 right-0.5 grid min-w-[18px] animate-pop place-items-center rounded-full bg-orange px-1 text-[10px] font-semibold text-white">{count}</span>}
          </button>
        </div>
      </div>
      <DesktopNav />
    </header>
  )
}

export function TrustBadges() {
  const items = [
    ['Ok', '100% secure payment'],
    ['2–4', 'Days to make'],
    ['Safe', 'Privacy protected'],
    ['Hi', 'Support that matters'],
  ]
  return (
    <ul className="grid grid-cols-2 gap-3 lg:grid-cols-4" aria-label="Why shop with us">
      {items.map(([badge, text]) => (
        <li key={text} className="card flex items-center gap-3 rounded-full px-3 py-2.5">
          <span className="grid h-9 min-w-9 place-items-center rounded-full bg-[#fdf0c8] px-2 text-xs font-bold text-olive">{badge}</span>
          <span className="text-[13px] font-medium text-ink">{text}</span>
        </li>
      ))}
    </ul>
  )
}

function Newsletter() {
  const [email, setEmail] = useState('')
  const [state, setState] = useState<'idle' | 'busy' | 'done' | 'error'>('idle')
  const submit = async (e: FormEvent) => {
    e.preventDefault()
    setState('busy')
    const { error } = await supabase.from('newsletter_subscribers').insert({ email: email.trim().toLowerCase() })
    // 23505 = already subscribed; treat as success so we never reveal who is on the list
    setState(!error || error.code === '23505' ? 'done' : 'error')
  }
  return (
    <div className="card grid grid-cols-1 items-center gap-6 px-6 py-7 sm:px-8 md:grid-cols-[auto_minmax(0,1fr)_1.4fr_auto]">
      <SiteImg slot="chick" alt="" width={84} height={55} className="hidden w-[84px] md:block" />
      <div>
        <p className="font-display text-lg font-bold text-olive">Join our little nest</p>
        <p className="text-sm text-muted">New designs, chick news and the odd treat. No spam.</p>
      </div>
      {state === 'done' ? (
        <p role="status" className="font-medium text-olive">Thank you! You’re on the list. 🐣</p>
      ) : (
        <form onSubmit={submit} className="flex gap-2">
          <label htmlFor="nl-email" className="sr-only">Email address</label>
          <input id="nl-email" type="email" required maxLength={254} autoComplete="email" placeholder="Email" value={email} onChange={(e) => setEmail(e.target.value)} className="input rounded-full" />
          <button className="btn-primary rounded-full" disabled={state === 'busy'}>{state === 'busy' ? 'Joining…' : 'Subscribe'}</button>
        </form>
      )}
      <p className="script text-2xl md:text-right">Made with love <span className="text-olive">for you.</span></p>
      {state === 'error' && <p role="alert" className="text-sm text-red-700 md:col-span-4">Could not subscribe. Please check your email and try again.</p>}
    </div>
  )
}

// the icon set has no brand logos, so these four are drawn here
const SOCIAL: [string, string, string][] = [
  ['Facebook', 'https://www.facebook.com/profile.php?id=61597530832028', 'M14 21v-7.5h2.7l.5-3.2H14V8.4c0-1 .4-1.8 1.8-1.8h1.5V3.8c-.4-.1-1.2-.2-2.1-.2-2.6 0-4.2 1.5-4.2 4.3v2.4H8.2v3.2H11V21'],
  ['Instagram', 'https://www.instagram.com/littlechicknest', 'M8 3h8a5 5 0 0 1 5 5v8a5 5 0 0 1-5 5H8a5 5 0 0 1-5-5V8a5 5 0 0 1 5-5zM12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8zM17.5 6.5h.01'],
  ['TikTok', 'https://www.tiktok.com/@little.chicknest', 'M14 3v11.5a3.5 3.5 0 1 1-3-3.46M14 3c.5 2.6 2.4 4.4 5 4.6'],
  ['YouTube', 'https://www.youtube.com/@littlechicknest', 'M6.5 5.5h11a4 4 0 0 1 4 4v5a4 4 0 0 1-4 4h-11a4 4 0 0 1-4-4v-5a4 4 0 0 1 4-4zM10 9.5l5 2.5-5 2.5z'],
]
const Social = () => (
  <ul className="flex gap-2 pt-1">
    {SOCIAL.map(([name, href, d]) => (
      <li key={name}><a href={href} target="_blank" rel="noopener noreferrer" aria-label={`Little Chick Nest on ${name}`} className="grid size-10 place-items-center rounded-full border border-olive/25 text-olive transition hover:border-orange hover:text-orange-2">
        <svg viewBox="0 0 24 24" className="size-5" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d={d} /></svg>
      </a></li>
    ))}
  </ul>
)

function Footer() {
  const cols: [string, [string, string][]][] = [
    ['Shop', [['/shop?category=Men', "Men's"], ['/shop?category=Women', "Women's"], ['/shop?category=Kids', "Kids'"], ['/shop?category=Accessories', 'Accessories'], ['/shop', 'Shop all']]],
    ['Help', [['/orders', 'Track my order'], ['/shipping-returns', 'Shipping & returns'], ['/faq', 'Help & FAQ'], ['/contact', 'Contact us']]],
    ['Account', [['/account', 'My account'], ['/wishlist', 'Wishlist'], ['/account/addresses', 'Addresses'], ['/account/delete', 'Delete my account']]],
  ]
  return (
    <footer className="mt-12">
      <div className="container-x"><Newsletter /></div>
      <div className="mt-10 bg-cream-2">
        <div className="container-x grid grid-cols-1 gap-10 py-12 md:grid-cols-[1.4fr_repeat(3,1fr)]">
          <div className="space-y-3">
            <a href={`${MAIN_SITE}/`} className="inline-block" aria-label="Little Chick Nest home page"><Logo className="h-24" /></a>
            <p className="max-w-xs text-sm text-muted">The official shop of Little Chick Nest. Wear it. Love it. Support our flock.</p>
            <p className="max-w-xs text-[13px] text-muted">Every piece is made to order, just for you, and shipped with tracking.</p>
            <a href={`${MAIN_SITE}/`} className="inline-flex items-center gap-1 text-sm font-semibold text-orange-2 hover:text-orange">Visit littlechicknest.com <ArrowUpRight className="size-4" aria-hidden /></a>
            <Social />
          </div>
          {cols.map(([title, links]) => (
            <nav key={title} aria-label={title}>
              <p className="mb-3 text-[13px] font-bold tracking-wider text-olive uppercase">{title}</p>
              <ul className="space-y-2 text-sm">
                {links.map(([to, label]) => <li key={to}><Link to={to} className="text-ink/75 hover:text-orange-2">{label}</Link></li>)}
              </ul>
            </nav>
          ))}
        </div>
        <div className="border-t border-sand/70">
          <div className="container-x flex flex-col items-center justify-between gap-3 py-5 text-[13px] text-ink/70 md:flex-row">
            <p>© All Rights Reserved {YEAR} | Little Chick Nest</p>
            <nav aria-label="Legal" className="flex flex-wrap justify-center gap-x-5 gap-y-1">
              <Link to="/terms" className="hover:text-orange-2">Terms &amp; Conditions</Link>
              <Link to="/privacy-policy" className="hover:text-orange-2">Privacy Policy</Link>
              <Link to="/cookie-policy" className="hover:text-orange-2">Cookie Policy</Link>
            </nav>
            <p className="inline-flex items-center gap-1.5 rounded-md border border-sand bg-paper px-2.5 py-1 text-[11px] font-medium text-muted" aria-label="Secure payments powered by Stripe">
              Powered by <span className="font-sans text-[15px] leading-none font-bold tracking-tight text-[#635bff]">stripe</span>
            </p>
          </div>
        </div>
      </div>
    </footer>
  )
}

// asks for ad-cookie consent (Meta Pixel); reopened by the "lcn-cookie-settings" event (Cookie Policy page)
function CookieNotice() {
  const [show, setShow] = useState(() => adConsent() === null)
  useEffect(() => {
    const open = () => setShow(true)
    window.addEventListener('lcn-cookie-settings', open)
    return () => window.removeEventListener('lcn-cookie-settings', open)
  }, [])
  if (!show) return null
  const choose = (yes: boolean) => { setAdConsent(yes); setShow(false) }
  return (
    <div role="region" aria-label="Cookie choices" className="fixed inset-x-3 bottom-3 z-50 mx-auto max-w-lg animate-fade-up rounded-xl border border-line bg-paper p-4 shadow-[var(--shadow-lift)]">
      <p className="text-sm text-ink/85">
        We use essential storage to run the shop. With your OK, we also use Meta (Facebook) ad cookies to measure our ads and show you relevant ones.{' '}
        <Link to="/cookie-policy" className="font-semibold text-orange-2 underline">Cookie Policy</Link>
      </p>
      <div className="mt-3 flex gap-2">
        <button type="button" onClick={() => choose(false)} className="btn-ghost flex-1">Reject</button>
        <button type="button" onClick={() => choose(true)} className="btn-dark flex-1">Accept</button>
      </div>
    </div>
  )
}

export default function Layout() {
  const { pathname, search: query, hash } = useLocation()
  const [menu, setMenu] = useState(false)
  const [search, setSearch] = useState(false)
  const { setOpen: setCartOpen } = useCart()
  const closeMenu = useCallback(() => setMenu(false), [])
  const closeSearch = useCallback(() => setSearch(false), [])
  useEffect(() => { track('PageView') }, [pathname])
  // a new page starts at the top, or at its #section (e.g. #reviews) once that part has rendered
  useEffect(() => {
    const id = hash.slice(1)
    if (!id) { window.scrollTo(0, 0); return }
    let tries = 0
    const t = setInterval(() => {
      const el = document.getElementById(decodeURIComponent(id))
      if (el) { el.scrollIntoView({ block: 'start' }); clearInterval(t) } else if (++tries > 40) clearInterval(t)
    }, 100)
    return () => clearInterval(t)
  }, [pathname, hash])
  // any page change (a link inside an overlay, the browser's Back button) closes the menu, search and basket
  useEffect(() => { setMenu(false); setSearch(false); setCartOpen(false) }, [pathname, query, setCartOpen])
  // "/" opens search, like most shops
  useEffect(() => {
    const on = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement
      // not while a dialog (size guide, basket…) is open: it would open behind it
      if (e.key === '/' && !['INPUT', 'TEXTAREA', 'SELECT'].includes(t.tagName) && !t.isContentEditable && !overlayOpen()) { e.preventDefault(); setMenu(false); setSearch(true) }
    }
    document.addEventListener('keydown', on)
    return () => document.removeEventListener('keydown', on)
  }, [])

  return (
    <>
      {/* a button, not href="#main": the URL hash belongs to the router */}
      <button type="button" onClick={() => document.getElementById('main')?.focus()} className="sr-only focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus:z-[90] focus:rounded focus:bg-white focus:px-3 focus:py-2">Skip to content</button>
      <AnnouncementBar />
      <TopBar onMenu={() => setMenu(true)} onSearch={() => setSearch(true)} />
      <main id="main" tabIndex={-1} className="min-h-[60vh] focus:outline-none"><Outlet /></main>
      <Footer />
      <MobileMenu open={menu} onClose={closeMenu} />
      <SearchDialog open={search} onClose={closeSearch} />
      <CartDrawer />
      <CookieNotice />
      <Toaster />
    </>
  )
}
