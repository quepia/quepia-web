import type { LucideIcon } from "lucide-react"

// El color va en el ícono y el título, sin fondo.
const TONES = {
  neutral: "text-sys-strong",
  success: "text-sys-ok",
  warning: "text-sys-warn",
  danger: "text-sys-danger",
  info: "text-sys-soft",
} as const

export function StatusCard({
  icon: Icon,
  title,
  children,
  tone = "neutral",
}: {
  icon: LucideIcon
  title: string
  children: React.ReactNode
  tone?: keyof typeof TONES
}) {
  return (
    <section className="flex items-start gap-2.5 rounded-lg border border-sys-line px-4 py-3 text-[13px]">
      <Icon className={`mt-0.5 h-4 w-4 shrink-0 ${TONES[tone]}`} aria-hidden="true" />
      <div className="min-w-0">
        <h2 className={`font-semibold ${TONES[tone]}`}>{title}</h2>
        <div className="mt-0.5 max-w-[75ch] leading-5 text-sys-soft">{children}</div>
      </div>
    </section>
  )
}
