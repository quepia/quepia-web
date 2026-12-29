"use client"

import { ChevronRight } from "lucide-react"
import { cn } from "@/lib/sistema/utils"

/** Lo ocasional de un formulario. Plegado dice qué hay adentro y con qué valores quedó. */
export function Fold({ title, summary, defaultOpen, className, children }: {
  title: React.ReactNode
  summary?: React.ReactNode
  defaultOpen?: boolean
  className?: string
  children: React.ReactNode
}) {
  return (
    <details open={defaultOpen} className={cn("group border-t border-sys-line", className)}>
      <summary className="flex min-h-11 cursor-pointer list-none items-center gap-2 py-2 text-[13px] text-sys-soft hover:text-sys-strong [&::-webkit-details-marker]:hidden">
        <ChevronRight className="h-3.5 w-3.5 shrink-0 text-sys-dim transition-transform group-open:rotate-90" aria-hidden />
        <span className="shrink-0 font-medium">{title}</span>
        {summary && <span className="min-w-0 truncate text-[12px] text-sys-dim group-open:hidden">{summary}</span>}
      </summary>
      <div className="space-y-4 pb-4 pt-1">{children}</div>
    </details>
  )
}
