"use client"

import { useSearchParams } from "next/navigation"
import { Page, PageHeader } from "@/components/sistema/ui"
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
      view("dashboard", "Lo que hay que resolver hoy: lo vencido, lo del día y las piezas que esperan revisión. Al lado, lo que viene en la semana; abajo, cada cliente con sus cifras."),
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
    <Page className="max-w-5xl">
      <PageHeader title="Ayuda" />
      <div className="flex flex-col gap-6 md:flex-row md:gap-10">
        <nav aria-label="Temas de ayuda" className="flex shrink-0 flex-wrap gap-1 md:w-44 md:flex-col md:self-start">
          {sections.map((section) => (
            <button
              key={section.id}
              onClick={() => openSection(section.id)}
              aria-current={section.id === active.id ? "page" : undefined}
              className={cn(
                "min-h-8 rounded-md px-3 text-left text-[13px] transition-colors [@media(pointer:coarse)]:min-h-10",
                section.id === active.id ? "bg-sys-column font-medium text-sys-strong" : "text-sys-dim hover:text-sys-strong"
              )}
            >
              {section.title}
            </button>
          ))}
        </nav>
        <article className="min-w-0 flex-1">
          <h2 className="text-[15px] font-semibold text-sys-strong">{active.title}</h2>
          {active.intro && <p className="mt-0.5 text-[13px] text-sys-dim">{active.intro}</p>}
          <dl className="mt-3 divide-y divide-sys-line border-t border-sys-line">
            {active.entries.map((entry) => (
              <div key={entry.title} className="py-3 sm:grid sm:grid-cols-[11rem_1fr] sm:gap-6">
                <dt className="text-[13px] font-medium text-sys-strong">{entry.title}</dt>
                <dd className="mt-0.5 max-w-[65ch] text-[13px] leading-[1.55] text-sys-soft sm:mt-0">{entry.text}</dd>
              </div>
            ))}
          </dl>
        </article>
      </div>
    </Page>
  )
}
