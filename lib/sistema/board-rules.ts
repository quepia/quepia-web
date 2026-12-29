import type { ColumnWithTasks, Task } from '@/types/sistema';
import { nextDateKey } from './board-view.ts';

export type TaskSortOrder = 'deadline' | 'priority' | 'manual';

const PRIORITY_RANK: Record<string, number> = { P1: 0, P2: 1, P3: 2, P4: 3 };
const publishTime = (task: Task) => (task.planned_publish_at ? Date.parse(task.planned_publish_at) || 0 : 0);
const rank = (task: Task) => PRIORITY_RANK[task.priority] ?? 3;

export function sortTasks(tasks: Task[], order: TaskSortOrder): Task[] {
  return [...tasks].sort((a, b) => {
    if (order === 'deadline') {
      const aDate = nextDateKey(a);
      const bDate = nextDateKey(b);
      if (!aDate && bDate) return 1;
      if (aDate && !bDate) return -1;
      if (aDate && bDate && aDate !== bDate) return aDate.localeCompare(bDate);
      // El mismo día, primero lo que sale antes.
      const [aTime, bTime] = [publishTime(a), publishTime(b)];
      if (aTime && bTime && aTime !== bTime) return aTime - bTime;
    }
    if (order !== 'manual' && rank(a) !== rank(b)) return rank(a) - rank(b);
    return a.orden - b.orden || a.created_at.localeCompare(b.created_at);
  });
}

/** Orden completo de una columna con `taskId` ubicada antes de `beforeId` (null = al final). */
export function orderWithTaskAt(sorted: Task[], taskId: string, beforeId: string | null): string[] {
  const ids = sorted.map((task) => task.id).filter((id) => id !== taskId);
  const index = beforeId ? ids.indexOf(beforeId) : -1;
  ids.splice(index < 0 ? ids.length : index, 0, taskId);
  return ids;
}

export const openTasks = (column: ColumnWithTasks) => column.tasks.filter((task) => !task.completed);

/**
 * Decide con los datos que el tablero ya tiene si una tarea puede entrar a una
 * columna. No usa la red: el movimiento se resuelve en el momento.
 */
export function findMoveBlocker(
  task: Task,
  target: ColumnWithTasks,
  columns: ColumnWithTasks[],
): { title: string; description: string } | null {
  if (task.column_id === target.id) return null;

  if (target.wip_limit && !task.completed && openTasks(target).length >= target.wip_limit) {
    return {
      title: 'La columna está completa',
      description: `«${target.nombre}» permite hasta ${target.wip_limit} tareas abiertas.`,
    };
  }

  const lastColumnId = columns[columns.length - 1]?.id;
  if (task.blocking_subtasks && target.id === lastColumnId) {
    const incomplete = (task.subtasks || []).filter((subtask) => !subtask.completed).length;
    if (incomplete > 0) {
      return {
        title: 'Faltan subtareas',
        description: `«${task.titulo}» tiene ${incomplete === 1 ? '1 subtarea' : `${incomplete} subtareas`} sin completar.`,
      };
    }
  }

  // Una dependencia completada no está en el tablero: cuenta como resuelta.
  const dependencyIds = new Set(task.dependency_ids || []);
  if (dependencyIds.size > 0) {
    const waiting = columns
      .filter((column) => column.id !== lastColumnId)
      .flatMap((column) => openTasks(column))
      .filter((candidate) => dependencyIds.has(candidate.id));
    if (waiting.length > 0) {
      return {
        title: 'Depende de otra tarea',
        description: `Antes hay que terminar ${waiting.map((item) => `«${item.titulo}»`).join(', ')}.`,
      };
    }
  }

  return null;
}
