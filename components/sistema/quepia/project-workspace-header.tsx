"use client"

import type { ReactNode } from "react"
import { cn } from "@/lib/sistema/utils"

export type ProjectWorkspaceSection = "production" | "stories" | "intelligence"

const SECTIONS: { id: ProjectWorkspaceSection; label: string }[] = [
  { id: "production", label: "Tablero" },
  { id: "stories", label: "Historias" },
  { id: "intelligence", label: "Inteligencia" },
]

interface ProjectWorkspaceHeaderProps {
  projectName: string
  activeSection: ProjectWorkspaceSection
  onSectionChange: (section: ProjectWorkspaceSection) => void
  actions?: ReactNode
}

export function ProjectWorkspaceHeader({
  projectName,
  activeSection,
  onSectionChange,
  actions,
}: ProjectWorkspaceHeaderProps) {
  return (
    <div className="flex shrink-0 items-stretch justify-between gap-3 border-b border-sys-line/70 px-3 sm:px-5">
      {/* El nombre del proyecto ya está en la ubicación, justo arriba. */}
      <h1 className="sr-only">{projectName}</h1>
      <nav aria-label="Secciones del proyecto" className="flex shrink-0 gap-4 sm:gap-5">
        {SECTIONS.map(({ id, label }) => (
          <button
            key={id}
            type="button"
            onClick={() => onSectionChange(id)}
            aria-current={activeSection === id ? "page" : undefined}
            className={cn(
              "-mb-px h-11 border-b-2 text-[13px] font-medium transition-colors focus-visible:!outline-offset-[-2px]",
              activeSection === id
                ? "border-sys-strong text-sys-strong"
                : "border-transparent text-sys-dim hover:text-sys-soft",
            )}
          >
            {label}
          </button>
        ))}
      </nav>
      {actions ? <div className="flex min-w-0 items-center gap-1.5 overflow-x-auto">{actions}</div> : null}
    </div>
  )
}
