"use client"

import { useSearchParams } from "next/navigation"
import { cn } from "@/lib/sistema/utils"
import { VIEW_LABELS, type SistemaView } from "@/lib/sistema/navigation"

interface DocEntry {
  title: string
  text: string
}

const view = (id: SistemaView, text: string): DocEntry => ({ title: VIEW_LABELS[id], text })

const SECTIONS: { id: string; title: string; adminOnly?: boolean; intro: string; entries: DocEntry[] }[] = [
  {
    id: "inicio",
    title: "Por dónde empezar",
    intro: "Un recorrido corto para el día a día.",
    entries: [
      { title: "1. Abrí Hoy", text: "Arriba están las tareas vencidas y las del día. Más abajo, las que todavía no tienen fecha: ahí mismo podés ponerles responsable y día." },
      { title: "2. Entrá a tu cliente", text: "Desde la lista de proyectos del menú. Ahí está su tablero, con las tareas por etapa." },
      { title: "3. Mirá la campana", text: "Te avisa cuando te asignan una tarea, la comentan o un cliente responde. Al tocar un aviso se abre la tarea." },
      { title: "4. Planificá en Calendario", text: "Junta las tareas con fecha y los eventos de todos los clientes." },
    ],
  },
  {
    id: "tabs-principales",
    title: "Secciones",
    intro: "Lo que ve todo el equipo.",
    entries: [
      view("dashboard", "Resumen general: tareas de hoy, vencidas, próximas, eventos y piezas que esperan revisión."),
      view("today", "Lo vencido, lo de hoy y lo que falta ordenar. «Mías» muestra solo tus tareas. Las ideas y referencias quedan aparte."),
      view("inbox", "Todas las tareas que cambiaron en los últimos 7 días. Para lo que te toca a vos, usá la campana."),
      view("search", "Busca por tarea, cliente, responsable, columna o etiqueta, con o sin tildes. También filtra por estado, prioridad y fecha."),
      view("upcoming", "Tareas desde mañana, agrupadas por día."),
      view("calendar", "Tareas y eventos por mes. Podés crear eventos, armar un plan con IA y borrar los de un cliente. Antes de borrar te muestra la lista exacta."),
      view("workload", "Cuántas tareas tiene cada persona por día, de hoy en adelante. Tocá un número para ver cuáles son."),
      view("completed", "Lo terminado, de lo más reciente a lo más viejo. Podés reabrir una tarea con el tilde."),
      view("portfolio", "Una fila por cliente: cuánto se completó, qué queda abierto, qué está vencido y la próxima fecha."),
    ],
  },
  {
    id: "proyectos",
    title: "Clientes y tableros",
    intro: "Cómo se trabaja dentro de un cliente.",
    entries: [
      { title: "Mover tareas", text: "Arrastrá la tarjeta a otra columna. Si no se mueve, puede ser por el límite de la columna, una subtarea bloqueante o una dependencia pendiente." },
      { title: "Abrir una tarea", text: "Ahí están la descripción, el responsable, la fecha, los comentarios, las subtareas y los archivos para revisión." },
      { title: "Acciones del cliente", text: "Con los tres puntos junto al nombre, o con clic derecho: editar, ver miembros o marcar como favorito." },
      { title: "Cliente o carpeta", text: "Un cliente nace con su tablero. Una carpeta sirve para agrupar clientes y nace sin columnas." },
    ],
  },
  {
    id: "tabs-admin",
    title: "Administración",
    adminOnly: true,
    intro: "Estas secciones solo aparecen para administradores.",
    entries: [
      view("crm", "Contactos y oportunidades por etapa. Desde ahí se arma la propuesta o se crea el proyecto."),
      view("proposals", "Propuestas comerciales con ítems y precios, para enviar por enlace."),
      view("accounting", "Cuentas, cobros, gastos, aportes e inversiones."),
      view("social", "Métricas y gestión de las redes de los clientes."),
      view("publications", "Publicaciones programadas y su estado."),
      view("monthly-backups", "Copias mensuales del material de los clientes."),
      view("efemerides", "Fechas clave por cliente. Muestra cuándo cae la próxima vez y avisa por correo antes."),
      view("admin-users", "Quién entra al sistema y con qué permisos."),
      view("admin-projects", "Los trabajos que se muestran en el sitio público. No es lo mismo que «Avance de clientes»."),
      view("admin-services", "Los servicios que se muestran en el sitio."),
      view("admin-team", "Las personas que se muestran en el sitio."),
      view("admin-config", "Textos y datos de contacto del sitio."),
    ],
  },
  {
    id: "dudas",
    title: "Dudas frecuentes",
    intro: "",
    entries: [
      { title: "No veo una sección del menú", text: "Las de administración solo aparecen si tu usuario es administrador." },
      { title: "Completé una tarea por error", text: "En el aviso que aparece tocá «Deshacer». Si ya se fue, buscala en Completadas y destildala." },
      { title: "¿Cada cuánto se actualiza?", text: "Al volver a la pestaña y cada uno o dos minutos. No hace falta recargar la página." },
      { title: "¿Dónde elijo qué correos recibo?", text: "En Ajustes. Lo que apagues ahí deja de llegarte." },
    ],
  },
]

/** Enlaces viejos a secciones que se unieron. */
const SECTION_ALIASES: Record<string, string> = { atajos: "inicio" }

export function DocsView({ isAdmin = false }: { isAdmin?: boolean }) {
  const searchParams = useSearchParams()
  const sections = SECTIONS.filter((section) => isAdmin || !section.adminOnly)
  const requested = searchParams.get("docs") || "inicio"
  const active = sections.find((section) => section.id === (SECTION_ALIASES[requested] || requested)) || sections[0]

  const openSection = (sectionId: string) => {
    const url = new URL(window.location.href)
    url.searchParams.set("view", "docs")
    url.searchParams.set("docs", sectionId)
    window.history.replaceState({}, "", url)
  }

  return (
    <div className="flex-1 overflow-y-auto">
      <div className="mx-auto flex max-w-4xl flex-col gap-5 px-3 py-5 sm:px-6 md:flex-row md:gap-8">
        <nav aria-label="Temas de ayuda" className="flex shrink-0 flex-wrap gap-1 md:w-48 md:flex-col">
          {sections.map((section) => (
            <button
              key={section.id}
              onClick={() => openSection(section.id)}
              aria-current={section.id === active.id ? "page" : undefined}
              className={cn(
                "min-h-10 rounded-lg px-3 text-left text-sm transition-colors",
                section.id === active.id ? "bg-white/[0.08] text-white" : "text-white/55 hover:bg-white/[0.04] hover:text-white"
              )}
            >
              {section.title}
            </button>
          ))}
        </nav>
        <article className="min-w-0 flex-1">
          <h2 className="text-lg font-semibold text-white">{active.title}</h2>
          {active.intro && <p className="mt-1 text-sm text-white/50">{active.intro}</p>}
          <dl className="mt-4 divide-y divide-white/[0.06] border-y border-white/[0.06]">
            {active.entries.map((entry) => (
              <div key={entry.title} className="py-3 sm:grid sm:grid-cols-[11rem_1fr] sm:gap-4">
                <dt className="text-sm font-medium text-white/90">{entry.title}</dt>
                <dd className="mt-0.5 text-sm leading-6 text-white/55 sm:mt-0">{entry.text}</dd>
              </div>
            ))}
          </dl>
        </article>
      </div>
    </div>
  )
}
