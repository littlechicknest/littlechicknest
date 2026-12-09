import { useEffect, useState } from 'react'
import { parseTime } from './shop'
import { supabase } from './supabase'

// The cancel window is decided by the server's clock, so the countdown must follow it too: a phone with a wrong
// clock would otherwise show the wrong time left. `offset` = server time minus device time.
let offset = 0
let synced: Promise<void> | null = null

/** Asks the server what time it is (once per page load, or again after `force`) and remembers how far the device clock is off. */
export function syncServerTime(force = false): Promise<void> {
  if (force) synced = null
  synced ??= (async () => {
    const t0 = Date.now()
    const { data, error } = await supabase.rpc('server_time')
    const t1 = Date.now()
    if (!error && typeof data === 'string') offset = parseTime(data) - (t0 + t1) / 2 // the reply was made about half-way through the round trip
    else synced = null // try again next time
  })()
  return synced
}

export const serverNow = () => Date.now() + offset

/** Milliseconds until `target` (a time in ms), by the server's clock, ticking every second; null until the server time is known. */
export function useCountdown(target: number | null): number | null {
  const [, tick] = useState(0)
  const [ready, setReady] = useState(false)
  useEffect(() => {
    let active = true
    syncServerTime().then(() => active && setReady(true))
    return () => { active = false }
  }, [])
  useEffect(() => {
    if (target == null) return
    const t = setInterval(() => tick((n) => n + 1), 1000)
    return () => clearInterval(t)
  }, [target])
  return target == null || !ready ? null : target - serverNow()
}
