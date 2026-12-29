/** Nombre de cada sección, el mismo en el menú, el encabezado y la ayuda. */
export const VIEW_LABELS = {
  dashboard: "Dashboard",
  today: "Hoy",
  upcoming: "Próximas",
  completed: "Completadas",
  search: "Buscar",
  inbox: "Actividad",
  calendar: "Calendario",
  workload: "Carga",
  portfolio: "Avance de clientes",
  docs: "Ayuda",
  crm: "CRM",
  proposals: "Propuestas",
  accounting: "Contabilidad",
  social: "Gestión social",
  publications: "Publicaciones",
  "monthly-backups": "Backups mensuales",
  efemerides: "Efemérides",
  "admin-users": "Usuarios",
  "admin-projects": "Portfolio web",
  "admin-services": "Servicios",
  "admin-team": "Equipo",
  "admin-config": "Configuración",
} as const

export type SistemaView = keyof typeof VIEW_LABELS

export const ADMIN_VIEWS: ReadonlySet<string> = new Set<SistemaView>([
  "admin-users",
  "admin-projects",
  "admin-services",
  "admin-config",
  "admin-team",
  "accounting",
  "crm",
  "proposals",
  "efemerides",
  "social",
  "publications",
  "monthly-backups",
])

/** Enlaces viejos que siguen funcionando. */
const VIEW_ALIASES: Record<string, SistemaView> = { filters: "search" }

export interface DashboardRoute {
  view: SistemaView | "project"
  projectId: string | null
  section: "production" | "stories" | "intelligence"
  taskId: string | null
  /** Pidió una sección de administración sin tener permiso. */
  denied: boolean
}

function isView(value: string): value is SistemaView {
  return Object.hasOwn(VIEW_LABELS, value)
}

/** Lo que se muestra sale siempre de la dirección: no hay otro estado que pueda contradecirla. */
export function resolveDashboardRoute(params: URLSearchParams, isAdmin: boolean): DashboardRoute {
  const taskId = params.get("taskId")
  // Los avisos de comentarios de clientes guardan el proyecto como `projectId`.
  const projectId = params.get("project") || (taskId ? null : params.get("projectId"))
  if (projectId) {
    const section = params.get("section")
    return {
      view: "project",
      projectId,
      section: section === "intelligence" || section === "stories" ? section : "production",
      taskId,
      denied: false,
    }
  }

  const requested = params.get("view") || "dashboard"
  const resolved = VIEW_ALIASES[requested] || requested
  const view = isView(resolved) ? resolved : "dashboard"
  const denied = ADMIN_VIEWS.has(view) && !isAdmin
  return { view: denied ? "dashboard" : view, projectId: null, section: "production", taskId, denied }
}
