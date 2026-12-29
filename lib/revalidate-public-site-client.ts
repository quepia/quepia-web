"use client"

import { useCallback } from "react"
import { revalidatePublicSite } from "@/lib/actions/revalidate-public-site"
import { useToast } from "@/components/ui/toast-provider"

/**
 * Avisa que un cambio se guardó y actualiza la web pública. Si solo falla la
 * actualización, el cambio igual quedó guardado y el aviso lo dice.
 */
export function useAnnounceSaved() {
  const { toast } = useToast()
  return useCallback(async (title: string) => {
    try {
      await revalidatePublicSite()
      toast({ title, variant: "success" })
    } catch (error) {
      console.error("[PublicSite] Saved, but revalidation failed", error)
      toast({ title, description: "La web pública todavía muestra lo anterior; se actualiza sola más tarde.", variant: "warning" })
    }
  }, [toast])
}
