import { z } from "zod"

const isoDate = z.string().max(40).refine(
  (value) => /^\d{4}-\d{2}-\d{2}(T.+)?$/.test(value) && !Number.isNaN(Date.parse(value)),
  "La fecha no es válida",
)

const eventSchema = z.object({
  titulo: z.string().trim().min(1, "Falta el título").max(300),
  descripcion: z.string().max(20_000).nullish(),
  tipo: z.enum(["publicacion", "reunion", "deadline", "entrega", "otro"]).default("publicacion"),
  fecha_inicio: isoDate,
  todo_el_dia: z.boolean().default(true),
  color: z.string().regex(/^#[0-9a-fA-F]{6}$/, "El color no es válido").default("#22c55e"),
})

// Las claves de más (por ejemplo un userId) se descartan: el autor sale de la sesión.
export const calendarImportSchema = z.object({
  projectId: z.uuid("El proyecto no es válido"),
  events: z.array(eventSchema).min(1, "No hay eventos para importar").max(200, "Se pueden importar hasta 200 eventos por vez"),
})

export function calendarImportRows(input: z.infer<typeof calendarImportSchema>, userId: string) {
  return input.events.map((event) => ({
    project_id: input.projectId,
    titulo: event.titulo,
    descripcion: event.descripcion ?? null,
    tipo: event.tipo,
    fecha_inicio: event.fecha_inicio,
    todo_el_dia: event.todo_el_dia,
    color: event.color,
    created_by: userId,
  }))
}
