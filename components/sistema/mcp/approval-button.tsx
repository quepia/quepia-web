"use client"

import { useState } from "react"
import { useRouter } from "next/navigation"
import { Button } from "@/components/sistema/ui"

interface ApprovalApiResponse {
  ok: boolean
  data?: {
    operation_id: string
    status: string
    approved_at: string | null
  }
  error?: {
    code: string
    message: string
  }
}
export function ApprovalButton({
  operationId,
  payloadHash,
  disabled,
  disabledReason,
}: {
  operationId: string
  payloadHash: string
  disabled: boolean
  disabledReason?: string
}) {
  const router = useRouter()
  const [isSubmitting, setIsSubmitting] = useState(false)
  const [message, setMessage] = useState<string | null>(null)
  const [approved, setApproved] = useState(false)

  async function approve() {
    setIsSubmitting(true)
    setMessage(null)

    try {
      const response = await fetch(`/api/mcp/approvals/${operationId}`, {
        method: "POST",
        credentials: "same-origin",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          intent: "approve_expense",
          viewed_hash: payloadHash,
        }),
      })
      const result = (await response.json()) as ApprovalApiResponse

      if (response.status === 401) {
        const redirectTo = encodeURIComponent(window.location.pathname)
        window.location.assign(`/auth/login?redirectTo=${redirectTo}`)
        return
      }

      if (!response.ok || !result.ok) {
        setMessage(
          result.error?.message ??
            "No se pudo registrar la aprobación. Volvé a cargar la página.",
        )
        return
      }

      setApproved(true)
      setMessage("Aprobación registrada. El gasto todavía no fue confirmado.")
      router.refresh()
    } catch {
      setMessage(
        "La base no respondió. La operación no fue aprobada.",
      )
    } finally {
      setIsSubmitting(false)
    }
  }

  return (
    <div>
      <Button
        variant="primary"
        className="min-h-10 px-4"
        loading={isSubmitting}
        disabled={disabled || approved}
        onClick={approve}
      >
        {isSubmitting
          ? "Verificando…"
          : approved
            ? "Aprobación registrada"
            : "Aprobar esta operación"}
      </Button>
      {(disabledReason || message) && (
        <p
          className={`mt-2 text-[13px] ${message && !approved ? "text-sys-warn" : "text-sys-dim"}`}
          role="status"
          aria-live="polite"
        >
          {message ?? disabledReason}
        </p>
      )}
    </div>
  )
}
