import Link from "next/link"
import { ArrowLeft, ShieldCheck } from "lucide-react"

export function McpShell({
  children,
  eyebrow,
  title,
  description,
}: {
  children: React.ReactNode
  eyebrow: string
  title: string
  description: string
}) {
  return (
    <main className="min-h-screen bg-[#0a0a0a] px-4 py-10 text-white sm:px-6 lg:px-8">
      <div className="mx-auto max-w-5xl">
        <nav className="mb-8 flex items-center justify-between gap-4">
          <Link
            href="/sistema"
            className="inline-flex items-center gap-2 text-sm text-white/55 transition-colors hover:text-white"
          >
            <ArrowLeft className="h-4 w-4" aria-hidden="true" />
            Volver al sistema
          </Link>
          <Link
            href="/sistema/mcp"
            className="inline-flex items-center gap-2 text-sm text-white/55 transition-colors hover:text-white"
          >
            <ShieldCheck className="h-4 w-4" aria-hidden="true" />
            Conexiones MCP
          </Link>
        </nav>

        <header className="mb-6 max-w-3xl">
          <p className="text-xs font-medium text-white/45">
            {eyebrow}
          </p>
          <h1 className="mt-1 text-2xl font-semibold tracking-tight text-white">
            {title}
          </h1>
          <p className="mt-2 max-w-2xl text-sm leading-6 text-white/55">
            {description}
          </p>
        </header>

        {children}
      </div>
    </main>
  )
}
