"use client"

import { useEffect, useRef, type RefObject } from "react"
import { useEscapeLayer } from "./useEscapeLayer"

const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'

/**
 * Teclado de un diálogo: Escape cierra solo el de arriba, Tab no se escapa y,
 * al cerrar, el foco vuelve a donde estaba.
 */
export function useDialog<T extends HTMLElement>(isOpen: boolean, onClose: () => void): RefObject<T | null> {
  const ref = useRef<T>(null)
  const isTopLayer = useEscapeLayer(isOpen, onClose)

  useEffect(() => {
    if (!isOpen) return

    const previousFocus = document.activeElement as HTMLElement | null
    if (ref.current && !ref.current.contains(document.activeElement)) {
      const first = ref.current.querySelector<HTMLElement>("[data-autofocus]")
        || ref.current.querySelector<HTMLElement>(FOCUSABLE)
      first?.focus()
    }

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Tab" || !isTopLayer() || !ref.current) return
      const items = Array.from(ref.current.querySelectorAll<HTMLElement>(FOCUSABLE)).filter((item) => item.offsetParent !== null)
      if (items.length === 0) return
      const first = items[0]
      const last = items[items.length - 1]
      const inside = ref.current.contains(document.activeElement)
      if (event.shiftKey && (!inside || document.activeElement === first)) {
        event.preventDefault()
        last.focus()
      } else if (!event.shiftKey && (!inside || document.activeElement === last)) {
        event.preventDefault()
        first.focus()
      }
    }

    window.addEventListener("keydown", handleKeyDown, true)
    return () => {
      window.removeEventListener("keydown", handleKeyDown, true)
      if (previousFocus?.isConnected) previousFocus.focus()
    }
  }, [isOpen, isTopLayer])

  return ref
}
