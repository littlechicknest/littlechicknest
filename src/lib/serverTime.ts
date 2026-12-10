import { useEffect, useState } from 'react'
import { parseTime } from './shop'
import { supabase } from './supabase'

// The cancel window is decided by the server's clock, so the countdown must follow it too: a phone with a wrong
// clock would otherwise show the wrong time left. `offset` = server time minus device time.
let offset = 0
let synced: Promise<void> | null = null

/** Asks the server what time it is (once per page load, or again after `force`) and remembers how far the device clock is off. */
let syncing: Promise<boolean> | null = null
/** Asks the server what time it is; resolves true once the device-clock offset is known. */
export function syncServerTime(force = false): Promise<boolean> {
  if (force) synced = null
  if (synced && !force) return synced.then(() => true)
  syncing ??= (async () => {
    const t0 = Date.now()
    const { data, error } = await supabase.rpc('server_time').then((r) => r, () => ({ data: null, error: true }))
    const t1 = Date.now()
    syncing = null
    if (error || typeof data !== 'string') return false // not known: try again later
    offset = parseTime(data) - (t0 + t1) / 2 // the reply was made about half-way through the round trip
    synced = Promise.resolve()
    return true
  })()
  return syncing
}

export const serverNow = () => Date.now() + offset

/** Milliseconds until `target` (a time in ms), by the server's clock, ticking every second; null until the server time is known. */
export function useCountdown(target: number | null): number | null {
  const [, tick] = useState(0)
  const [ready, setReady] = useState(false)
  useEffect(() => {
    let active = true, timer: ReturnType<typeof setTimeout> | undefined
    // without the server's time the countdown is not shown at all (a wrong phone clock could show minutes that don't exist)
    const tryIt = () => syncServerTime().then((ok) => { if (!active) return; if (ok) setReady(true); else timer = setTimeout(tryIt, 10_000) })
    tryIt()
    return () => { active = false; clearTimeout(timer) }
  }, [])
  useEffect(() => {
    if (target == null) return
    const t = setInterval(() => tick((n) => n + 1), 1000)
    return () => clearInterval(t)
  }, [target])
  return target == null || !ready ? null : target - serverNow()
}
