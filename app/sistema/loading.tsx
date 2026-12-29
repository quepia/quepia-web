import { Loading } from "@/components/sistema/ui"

export default function SistemaLoading() {
  return (
    <main className="flex min-h-[100svh] items-center justify-center bg-[#0a0a0a]" aria-busy="true">
      <Loading />
    </main>
  )
}
