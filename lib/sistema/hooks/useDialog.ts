"use client"

import { useEffect, useRef, type RefObject } from "react"

const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'

// Diálogos abiertos, del primero al último: solo responde al teclado el de arriba.
const openDialogs: symbol[] = []

/**
 * Teclado de un diálogo: Escape cierra solo el de arriba, Tab no se escapa y,
 * al cerrar, el foco vuelve a donde estaba.
 */
export function useDialog<T extends HTMLElement>(isOpen: boolean, onClose: () => void): RefObject<T | null> {
  const ref = useRef<T>(null)
  const onCloseRef = useRef(onClose)

  useEffect(() => {
    onCloseRef.current = onClose
  }, [onClose])

  useEffect(() => {
    if (!isOpen) return

    const id = Symbol("dialog")
    openDialogs.push(id)
    const previousFocus = document.activeElement as HTMLElement | null
    if (ref.current && !ref.current.contains(document.activeElement)) {
      const first = ref.current.querySelector<HTMLElement>("[data-autofocus]")
        || ref.current.querySelector<HTMLElement>(FOCUSABLE)
      first?.focus()
    }

    const handleKeyDown = (event: KeyboardEvent) => {
      if (openDialogs[openDialogs.length - 1] !== id) return

      if (event.key === "Escape") {
        event.preventDefault()
        event.stopImmediatePropagation()
        onCloseRef.current()
        return
      }

      if (event.key !== "Tab" || !ref.current) return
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
      const index = openDialogs.indexOf(id)
      if (index >= 0) openDialogs.splice(index, 1)
      if (previousFocus?.isConnected) previousFocus.focus()
    }
  }, [isOpen])

  return ref
}
