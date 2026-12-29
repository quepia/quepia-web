"use client"

import { useEffect, useRef } from "react"

/**
 * Vuelve a pedir los datos al regresar a la pestaña y cada tanto mientras está
 * a la vista. En segundo plano no pide nada.
 */
export function useRefreshOnReturn(refresh: () => void, { enabled = true, intervalMs = 60_000 }: { enabled?: boolean; intervalMs?: number } = {}) {
  const refreshRef = useRef(refresh)

  useEffect(() => {
    refreshRef.current = refresh
  }, [refresh])

  useEffect(() => {
    if (!enabled) return
    let lastRun = Date.now()

    const run = (minimumGap: number) => {
      if (document.visibilityState !== "visible" || Date.now() - lastRun < minimumGap) return
      lastRun = Date.now()
      refreshRef.current()
    }
    // Volver a la pestaña dispara «focus» y «visibilitychange» juntos.
    const handleReturn = () => run(5_000)
    const interval = window.setInterval(() => run(intervalMs - 1_000), intervalMs)

    window.addEventListener("focus", handleReturn)
    document.addEventListener("visibilitychange", handleReturn)
    return () => {
      window.clearInterval(interval)
      window.removeEventListener("focus", handleReturn)
      document.removeEventListener("visibilitychange", handleReturn)
    }
  }, [enabled, intervalMs])
}
