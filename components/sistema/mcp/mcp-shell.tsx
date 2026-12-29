import Link from "next/link"
import { ArrowLeft } from "lucide-react"

const NAV_LINK = "inline-flex min-h-10 items-center gap-1.5 text-[13px] text-sys-soft transition-colors hover:text-sys-strong"

export function McpShell({
  children,
  eyebrow,
  title,
  description,
}: {
  children: React.ReactNode
  eyebrow?: string
  title: string
  description: string
}) {
  return (
    <main className="min-h-screen bg-[#0a0a0a] px-4 py-4 text-sys-strong sm:px-6 sm:py-6">
      <div className="mx-auto max-w-4xl">
        <nav aria-label="MCP" className="mb-6 flex flex-wrap items-center justify-between gap-x-5 border-b border-sys-line pb-2">
          <Link href="/sistema" className={NAV_LINK}>
            <ArrowLeft className="h-4 w-4" aria-hidden="true" />
            Volver al sistema
          </Link>
          <span className="flex gap-5">
            <Link href="/sistema/mcp" className={NAV_LINK}>Conexiones</Link>
            <Link href="/sistema/mcp/actividad" className={NAV_LINK}>Actividad</Link>
          </span>
        </nav>

        <header className="mb-5">
          {eyebrow ? <p className="mb-1 text-[12px] text-sys-dim">{eyebrow}</p> : null}
          <h1 className="text-xl font-semibold text-sys-strong">{title}</h1>
          <p className="mt-1 max-w-[70ch] text-[13px] leading-5 text-sys-dim">{description}</p>
        </header>

        {children}
      </div>
    </main>
  )
}
