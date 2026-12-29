"use client"

import { Button } from "@/components/sistema/ui"

export default function SistemaError({ reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return (
    <main className="flex min-h-[100svh] items-center justify-center bg-[#0a0a0a] px-6">
      <div role="alert" className="w-full max-w-sm">
        <h1 className="text-xl font-semibold text-sys-strong">No pudimos cargar el sistema</h1>
        <p className="mt-2 text-[13px] text-sys-soft">Intentá de nuevo. Si sigue pasando, volvé a iniciar sesión.</p>
        <Button variant="primary" className="mt-6" onClick={reset}>Reintentar</Button>
      </div>
    </main>
  )
}
