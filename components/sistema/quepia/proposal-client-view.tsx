"use client"

import { useState } from "react"
import Image from "next/image"
import {
  CheckCircle2,
  XCircle,
  AlertCircle,
  FileText,
  Send,
} from "lucide-react"
import { cn } from "@/lib/sistema/utils"
import { submitProposalDecision, type PublicProposal } from "@/lib/sistema/actions/proposals"
import { formatMoney } from "@/lib/sistema/money"
import type { ProposalStatus } from "@/types/sistema"

type Decision = "accepted" | "rejected" | "changes_requested"

const DONE_MESSAGES: Record<Decision, string> = {
  accepted: "Listo, aceptaste la propuesta.",
  rejected: "Registramos que no vas a avanzar con esta propuesta.",
  changes_requested: "Recibimos tu pedido de cambios.",
}

const isWebLink = (url: string) => /^https?:\/\//i.test(url)

export function ProposalClientView({ proposal }: { proposal: PublicProposal }) {
  const [status, setStatus] = useState<ProposalStatus>(proposal.status)
  const [comments, setComments] = useState(proposal.comments)
  const [comment, setComment] = useState("")
  const [isSubmitting, setIsSubmitting] = useState(false)
  const [pending, setPending] = useState<"accepted" | "rejected" | null>(null)
  const [message, setMessage] = useState<{ text: string; failed: boolean } | null>(null)

  const { sections, items } = proposal
  const accepted = status === "accepted"
  const money = (amount: number | null) => formatMoney(amount, proposal.currency)

  const respond = async (decision: Decision) => {
    setIsSubmitting(true)
    setMessage(null)
    try {
      const result = await submitProposalDecision(proposal.public_token, decision, decision === "changes_requested" ? comment : undefined)
      if (!result.success) {
        setMessage({ text: result.error, failed: true })
        return
      }
      setStatus(result.status)
      setMessage({ text: DONE_MESSAGES[decision], failed: false })
      if (decision === "changes_requested") {
        setComments((current) => [
          ...current,
          { id: crypto.randomUUID(), content: comment.trim(), author_name: proposal.client_name || "Cliente" },
        ])
        setComment("")
      }
    } catch {
      setMessage({ text: "No pudimos registrar tu respuesta. Revisá la conexión y probá de nuevo.", failed: true })
    } finally {
      setPending(null)
      setIsSubmitting(false)
    }
  }

  const groupedItems = sections.map((section) => ({
    section,
    items: items.filter((item) => item.section_id === section.id),
  }))
  // Sin sección igual suman en el total: el cliente tiene que verlos.
  const looseItems = items.filter((item) => !sections.some((section) => section.id === item.section_id))
  if (looseItems.length > 0) {
    groupedItems.push({
      section: { id: "otros", title: "Otros", description: null, moodboard_links: null },
      items: looseItems,
    })
  }

  const proposalDate = proposal.created_at ? new Date(proposal.created_at) : null
  const formattedDate = proposalDate ? proposalDate.toLocaleDateString("es-AR", { timeZone: "America/Argentina/Cordoba" }) : "-"
  const proposalNumber = proposal.proposal_number ? `#${proposal.proposal_number}` : ""

  return (
    <div className="relative min-h-screen bg-[#070707] text-white">
      <div className="absolute inset-0 overflow-hidden pointer-events-none">
        <div className="absolute inset-0 bg-[radial-gradient(circle_at_top,_rgba(42,231,228,0.18),_transparent_60%)]" />
        <div className="absolute inset-0 bg-[radial-gradient(circle_at_bottom_right,_rgba(136,16,120,0.2),_transparent_55%)]" />
        <div className="absolute -top-32 left-1/2 h-[520px] w-[520px] -translate-x-1/2 rounded-full bg-quepia-cyan/20 blur-[180px]" />
        <div className="absolute top-10 right-10 h-[360px] w-[360px] rounded-full bg-quepia-magenta/22 blur-[180px]" />
        <div className="absolute bottom-0 left-10 h-[300px] w-[300px] rounded-full bg-white/10 blur-[200px]" />
      </div>

      <div className="max-w-6xl mx-auto px-4 sm:px-6 pt-24 pb-10 md:pt-28 relative">
        <div className="grid grid-cols-1 lg:grid-cols-[1.3fr_0.7fr] gap-8">
          <div className="space-y-8">
            <div className="rounded-3xl border border-white/15 bg-[#0c0c0c]/80 backdrop-blur-3xl p-6 md:p-10 relative overflow-hidden">
              <div className="absolute inset-0 bg-gradient-to-br from-white/15 via-transparent to-transparent pointer-events-none" />
              <div className="flex flex-wrap items-center gap-3 mb-6">
                <div className="flex items-center gap-2">
                  <div className="h-10 w-10 rounded-2xl bg-white/10 border border-white/15 flex items-center justify-center backdrop-blur-2xl overflow-hidden">
                    <Image src="/Logo_Quepia.svg" alt="Quepia" width={28} height={28} className="h-7 w-7 object-contain" />
                  </div>
                  <div>
                    <p className="text-xs uppercase tracking-[0.3em] text-white/40">Quepia Consultora</p>
                    <p className="text-sm text-white/70">hola@quepia.com</p>
                  </div>
                </div>
                <div className="ml-auto flex items-center gap-2">
                  <span className="text-[10px] uppercase tracking-[0.2em] text-white/40">Presupuesto</span>
                  <span className="text-sm text-white/70">{proposalNumber}</span>
                </div>
              </div>

              <div className="space-y-4">
                <div className="flex items-center gap-3">
                  <div className="px-3 py-1 rounded-full bg-quepia-cyan/10 text-quepia-cyan text-xs font-medium border border-quepia-cyan/20">
                    {proposal.project?.nombre || "Propuesta"}
                  </div>
                  {status === "sent" && (
                    <span className="text-sm text-cyan-300 flex items-center gap-1"><AlertCircle className="w-4 h-4" /> Enviada</span>
                  )}
                  {status === "accepted" && (
                    <span className="text-sm text-green-500 flex items-center gap-1"><CheckCircle2 className="w-4 h-4" /> Aceptada</span>
                  )}
                  {status === "changes_requested" && (
                    <span className="text-sm text-yellow-400 flex items-center gap-1"><AlertCircle className="w-4 h-4" /> Cambios solicitados</span>
                  )}
                  {status === "rejected" && (
                    <span className="text-sm text-red-500 flex items-center gap-1"><XCircle className="w-4 h-4" /> Rechazada</span>
                  )}
                </div>

                <h1 className="font-display text-2xl sm:text-3xl md:text-5xl font-light leading-tight">
                  {proposal.title}
                </h1>
                {proposal.summary && (
                  <p className="text-white/60 text-base md:text-lg leading-relaxed max-w-2xl">
                    {proposal.summary}
                  </p>
                )}
              </div>

              <div className="mt-8 grid grid-cols-1 md:grid-cols-3 gap-4">
                <div className="bg-[#0c0c0c]/75 border border-white/15 rounded-2xl p-4 backdrop-blur-3xl">
                  <p className="text-[11px] uppercase tracking-[0.3em] text-white/40">Cliente</p>
                  <p className="text-sm text-white/80 mt-2 break-words">{proposal.client_name || "Cliente"}</p>
                  <p className="text-xs text-white/40 break-words">{proposal.client_email || "—"}</p>
                </div>
                <div className="bg-[#0c0c0c]/75 border border-white/15 rounded-2xl p-4 backdrop-blur-3xl">
                  <p className="text-[11px] uppercase tracking-[0.3em] text-white/40">Fecha</p>
                  <p className="text-sm text-white/80 mt-2">{formattedDate}</p>
                  <p className="text-xs text-white/40">Validez: 30 días</p>
                </div>
                <div className="bg-[#0c0c0c]/75 border border-white/15 rounded-2xl p-4 backdrop-blur-3xl">
                  <p className="text-[11px] uppercase tracking-[0.3em] text-white/40">Moneda</p>
                  <p className="text-sm text-white/80 mt-2">{proposal.currency}</p>
                  <p className="text-xs text-white/40">Total: {money(proposal.total_amount)}</p>
                </div>
              </div>
            </div>

            <div className="space-y-6">
              {groupedItems.map(({ section, items: sectionItems }) => (
                <div key={section.id} className="bg-[#0c0c0c]/75 border border-white/15 rounded-3xl p-6 md:p-8 backdrop-blur-3xl">
                  <div className="flex items-center justify-between mb-4">
                    <h3 className="text-lg md:text-xl font-semibold text-white">{section.title}</h3>
                    <span className="text-xs text-white/40 uppercase tracking-[0.3em]">Alcance</span>
                  </div>
                  {section.description && (
                    <p className="text-sm text-white/50 mb-5">{section.description}</p>
                  )}
                  {(section.moodboard_links || []).some((link) => isWebLink(link.url)) && (
                    <div className="mb-5">
                      <p className="text-xs uppercase tracking-[0.3em] text-white/40 mb-3">Moodboard / Referencias</p>
                      <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                        {(section.moodboard_links || []).filter((link) => isWebLink(link.url)).map((link, index) => (
                          <a
                            key={`${section.id}-${index}`}
                            href={link.url}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="group border border-white/15 rounded-2xl p-4 bg-black/60 backdrop-blur-2xl hover:bg-white/10 transition-colors"
                          >
                            <p className="text-sm text-white/80 font-medium">
                              {link.label || "Referencia"}
                            </p>
                          <p className="text-xs text-white/40 mt-1 break-words">{link.url}</p>
                        </a>
                      ))}
                    </div>
                  </div>
                )}
                  <div className="space-y-3">
                    {sectionItems.map((item) => (
                      <div key={item.id} className="grid grid-cols-1 md:grid-cols-[2fr_1fr] gap-3 border border-white/15 rounded-2xl px-4 py-3 bg-black/70 backdrop-blur-2xl">
                        <div>
                          <p className="text-sm text-white/90 font-medium">{item.title}</p>
                          {item.description && <p className="text-xs text-white/40 mt-1">{item.description}</p>}
                        </div>
                        <div className="text-sm text-white/70 md:text-right flex flex-col gap-1">
                          <span className="text-xs text-white/40">Cantidad {Number(item.quantity).toLocaleString("es-AR")}</span>
                          <span>{money(item.unit_price)} c/u</span>
                          <span className="text-white font-semibold">{money(item.total_price)}</span>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              ))}
            </div>

            <div className="bg-gradient-to-r from-quepia-cyan/25 to-quepia-magenta/25 border border-white/15 rounded-3xl p-6 md:p-8 flex flex-col md:flex-row md:items-center md:justify-between gap-4 backdrop-blur-3xl">
              <div>
                <p className="text-xs uppercase tracking-[0.3em] text-white/50">Total final</p>
                <p className="text-3xl font-semibold">{money(proposal.total_amount)}</p>
              </div>
              <div className="flex items-center gap-3 text-white/60 text-sm">
                <FileText className="w-5 h-5 text-quepia-cyan" />
                Documento digital de propuesta
              </div>
            </div>
          </div>

          <div className="flex flex-col gap-6">
            <div className="rounded-3xl border border-white/15 bg-[#0c0c0c]/80 p-6 backdrop-blur-3xl">
              <h2 className="text-xs uppercase tracking-[0.3em] text-white/50 mb-4">Forma de pago</h2>
              <div className="grid grid-cols-2 gap-2 text-sm text-white/70">
                <div className="flex items-center gap-2">
                  <div className="h-4 w-4 rounded border border-white/20" />
                  Transferencia
                </div>
                <div className="flex items-center gap-2">
                  <div className="h-4 w-4 rounded border border-white/20" />
                  Contado
                </div>
                <div className="flex items-center gap-2">
                  <div className="h-4 w-4 rounded border border-white/20" />
                  Otro
                </div>
                <div className="text-xs text-white/30">A definir con el cliente</div>
              </div>
            </div>

            <div className="rounded-3xl border border-white/15 bg-[#0c0c0c]/80 p-6 backdrop-blur-3xl">
              <h2 className="text-xs uppercase tracking-[0.3em] text-white/50 mb-4">Tu decisión</h2>
              {accepted ? (
                <p className="text-sm text-green-500 flex items-center gap-2">
                  <CheckCircle2 className="w-5 h-5 shrink-0" />
                  Aceptaste esta propuesta. Si necesitás cambiar algo, escribinos a hola@quepia.com.
                </p>
              ) : pending ? (
                <div className="space-y-3">
                  <p className="text-sm text-white/80">
                    {pending === "accepted"
                      ? `¿Aceptás la propuesta por ${money(proposal.total_amount)}?`
                      : "¿Confirmás que no vas a avanzar con esta propuesta?"}
                  </p>
                  <div className="grid grid-cols-2 gap-3">
                    <button
                      type="button"
                      onClick={() => setPending(null)}
                      disabled={isSubmitting}
                      className="h-12 rounded-xl border border-white/15 text-white/70 disabled:opacity-50"
                    >
                      Volver
                    </button>
                    <button
                      type="button"
                      onClick={() => respond(pending)}
                      disabled={isSubmitting}
                      className={cn(
                        "h-12 rounded-xl font-semibold disabled:opacity-50",
                        pending === "accepted" ? "bg-green-500 text-black" : "bg-red-500 text-white"
                      )}
                    >
                      {isSubmitting ? "Enviando…" : pending === "accepted" ? "Sí, aceptar" : "Sí, rechazar"}
                    </button>
                  </div>
                </div>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <button
                    type="button"
                    onClick={() => setPending("accepted")}
                    disabled={isSubmitting}
                    className="h-12 rounded-xl border border-green-500/20 text-green-500 bg-green-500/10 transition-all disabled:opacity-50"
                  >
                    <CheckCircle2 className="inline-block mr-2 w-5 h-5" />
                    Aceptar
                  </button>
                  <button
                    type="button"
                    onClick={() => setPending("rejected")}
                    disabled={isSubmitting || status === "rejected"}
                    className="h-12 rounded-xl border border-red-500/20 text-red-500 bg-red-500/10 transition-all disabled:opacity-50"
                  >
                    <XCircle className="inline-block mr-2 w-5 h-5" />
                    {status === "rejected" ? "Rechazada" : "Rechazar"}
                  </button>
                </div>
              )}
              {message && (
                <p role="status" className={cn("text-sm mt-3", message.failed ? "text-red-400" : "text-white/70")}>{message.text}</p>
              )}
            </div>

            <div className="rounded-3xl border border-white/15 bg-[#0c0c0c]/80 p-6 flex flex-col gap-4 backdrop-blur-3xl">
              <div>
                <h3 className="text-xs uppercase tracking-[0.3em] text-white/50 mb-3">Comentarios</h3>
                {comments.length === 0 ? (
                  <div className="text-sm text-white/30">Sin comentarios todavía.</div>
                ) : (
                  <div className="space-y-3 max-h-[200px] overflow-y-auto pr-2">
                    {comments.map((c) => (
                      <div key={c.id} className="bg-white/5 border border-white/10 rounded-lg p-3">
                        <p className="text-xs text-white/50">{c.author_name}</p>
                        <p className="text-sm text-white/80 mt-1 whitespace-pre-wrap">{c.content}</p>
                      </div>
                    ))}
                  </div>
                )}
              </div>
              {!accepted && (
              <div>
                <h3 className="text-xs uppercase tracking-[0.3em] text-white/50 mb-3">Solicitar cambios</h3>
                <textarea
                  value={comment}
                  maxLength={5000}
                  onChange={(e) => setComment(e.target.value)}
                  className="w-full bg-white/5 border border-white/10 rounded-lg p-3 text-white text-sm min-h-[120px]"
                  placeholder="Escribí los cambios que necesitás"
                />
                <button
                  onClick={() => respond("changes_requested")}
                  disabled={isSubmitting || !comment.trim()}
                  className="mt-3 w-full flex items-center justify-center gap-2 px-4 py-2 rounded-lg bg-quepia-cyan text-black font-semibold disabled:opacity-50"
                >
                  <Send className="w-4 h-4" />
                  Enviar cambios
                </button>
              </div>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  )
}
