import { Clock, PackageCheck, Undo2 } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import type { Tables } from '../lib/database.types'
import { syncServerTime, useCountdown } from '../lib/serverTime'
import { formatLeft, formatMoment, formatOrder, heldUntil, parseTime } from '../lib/shop'
import { functionError, supabase } from '../lib/supabase'
import { Alert, toast } from './ui'

type Order = Tables<'orders'>

/**
 * Every paid order waits before it is placed with Gelato (the "cancel window"). While it waits the customer sees when it will be
 * placed, a live countdown and a cancel button. The countdown follows the SERVER's clock (see lib/serverTime) and the server
 * re-checks the time itself when the button is pressed, so a wrong phone clock can never cancel or keep an order wrongly.
 */
export function CancelWindow({ order, onChanged }: { order: Order; onChanged: () => void }) {
  const placeAt = heldUntil(order)
  if (order.status === 'cancelled' || order.status === 'refunded') return <CancelledNote order={order} />
  if (placeAt == null) return null
  return <Held order={order} placeAt={placeAt} onChanged={onChanged} />
}

function CancelledNote({ order }: { order: Order }) {
  if (order.status !== 'cancelled') return null
  const refunded = order.fulfillment_status === 'cancelled and refunded' || !!order.stripe_refund_id
  return (
    <div className="rounded-xl border border-line bg-cream-2/60 p-4 text-sm" role="status">
      <p className="flex items-center gap-2 font-semibold text-olive"><Undo2 className="size-4" aria-hidden /> Order cancelled{order.cancelled_at ? ` · ${formatMoment(parseTime(order.cancelled_at))}` : ''}</p>
      <p className="mt-1 text-ink/80">{refunded
        ? <>It was never placed with Gelato. We refunded <strong>{formatOrder(order.total_amount, order.currency)}</strong> to your original payment method. Your bank can take 5–10 days to show it.</>
        : <>It was not placed with Gelato. Your refund of <strong>{formatOrder(order.total_amount, order.currency)}</strong> is being confirmed with our payment provider and will go back to your original payment method. If you don’t see it within 10 days, please contact us.</>}</p>
    </div>
  )
}

function Held({ order, placeAt, onChanged }: { order: Order; placeAt: number; onChanged: () => void }) {
  const left = useCountdown(placeAt) // null until the server's time is known
  const [asking, setAsking] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const open = left != null && left > 0

  // once the window has closed the order is sent to Gelato within about a minute: keep looking until it shows as sent
  const changed = useRef(onChanged)
  useEffect(() => { changed.current = onChanged })
  const closed = left != null && left <= 0
  useEffect(() => {
    if (!closed) return
    changed.current()
    const t = setInterval(() => changed.current(), 15_000)
    return () => clearInterval(t)
  }, [closed])

  const cancel = async () => {
    setBusy(true); setError(null)
    const { data, error: err } = await supabase.functions.invoke<{ ok?: boolean; refunded?: boolean; already?: boolean }>('cancel-order', { body: { order_id: order.id } })
    if (err || !data?.ok) {
      setError(err ? await functionError(err) : 'Could not cancel your order. Please try again.')
      setBusy(false); setAsking(false)
      void syncServerTime(true) // maybe the clock is what was wrong
      onChanged()
      return
    }
    toast(data.refunded === false ? 'Order cancelled. Your refund is being confirmed.' : 'Order cancelled and refunded.')
    setBusy(false); setAsking(false)
    onChanged()
  }

  return (
    <div className="rounded-xl border border-yolk/50 bg-[#fffaeb] p-4 text-sm" role="region" aria-label="Cancel window">
      <p className="flex items-center gap-2 font-semibold text-olive">
        {open ? <Clock className="size-4" aria-hidden /> : <PackageCheck className="size-4" aria-hidden />}
        {open ? 'You can still cancel this order' : closed ? 'Placing your order with Gelato' : 'Checking the time…'}
      </p>

      <p className="mt-1.5 text-ink/80">
        {closed
          ? <>The cancel window has ended. Your order is being placed with <strong>Gelato</strong>, our print-on-demand partner, who print and ship it to you.</>
          : <>We hold every order for a short time before it is placed with <strong>Gelato</strong>, our print-on-demand partner, who print and ship it to you. Cancel any time before then for a full refund.</>}
      </p>

      <dl className="mt-3 grid gap-3 sm:grid-cols-2">
        <div>
          <dt className="label-caps">{closed ? 'Cancel window ended at' : 'Will be placed with Gelato at'}</dt>
          <dd className="mt-0.5 text-[15px] font-semibold text-olive">{formatMoment(placeAt)}</dd>
        </div>
        {!closed && (
          <div>
            <dt className="label-caps">Time left to cancel</dt>
            <dd className="mt-0.5 font-display text-2xl leading-none font-bold text-olive tabular-nums" aria-live="off">{left == null ? '–' : formatLeft(left)}</dd>
          </div>
        )}
      </dl>

      {error && <div className="mt-3"><Alert>{error}</Alert></div>}

      {open && !asking && (
        <button type="button" onClick={() => setAsking(true)} className="btn-ghost mt-4">Cancel this order</button>
      )}
      {open && asking && (
        <div className="mt-4 rounded-lg border border-line bg-paper p-3" role="alertdialog" aria-label="Confirm cancellation">
          <p className="font-medium text-ink">Cancel this order and refund {formatOrder(order.total_amount, order.currency)}?</p>
          <p className="mt-0.5 text-[13px] text-muted">Nothing will be printed. The refund goes back to your original payment method.</p>
          <div className="mt-3 flex flex-wrap gap-2">
            <button type="button" onClick={cancel} disabled={busy} className="btn-primary">{busy ? 'Cancelling…' : 'Yes, cancel and refund'}</button>
            <button type="button" onClick={() => setAsking(false)} disabled={busy} className="btn-ghost">Keep my order</button>
          </div>
        </div>
      )}
    </div>
  )
}
