import type { ProjectWithChildren } from "@/types/sistema"

/**
 * Una carpeta solo agrupa si tiene proyectos adentro. Hay clientes reales con
 * ícono de carpeta, y esos se tratan como cualquier otro cliente.
 */
export function isGroupingFolder(project: ProjectWithChildren) {
  return project.icon === "folder" && Boolean(project.children?.length)
}

/** Clientes y proyectos con tablero propio, en el orden del menú. */
export function flattenWorkProjects(projects: ProjectWithChildren[]): ProjectWithChildren[] {
  return projects.flatMap((project) => [
    ...(isGroupingFolder(project) ? [] : [project]),
    ...flattenWorkProjects(project.children || []),
  ])
}

/** El proyecto y todo lo que cuelga de él. */
export function collectProjectIds(project: ProjectWithChildren): string[] {
  return [project.id, ...(project.children || []).flatMap(collectProjectIds)]
}
