import type { Task } from '@/types/sistema';

/** Cómo se lee una tarea en el tablero: formato, título, fecha que importa y filtros. */

const TIME_ZONE = 'America/Argentina/Cordoba';
const DAY_MS = 86_400_000;
const dayNumber = (key: string) => Date.parse(`${key}T00:00:00Z`) / DAY_MS;
const plain = (text: string) => text.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();

// ---------------------------------------------------------------- Formato

export type TaskFormat = 'reel' | 'story' | 'carousel' | 'post' | 'video' | 'diseno' | 'copy' | 'strategy' | 'revision';

export const FORMAT_LABELS: Record<TaskFormat, string> = {
  reel: 'Reel', story: 'Historia', carousel: 'Carrusel', post: 'Posteo', video: 'Video',
  diseno: 'Diseño', copy: 'Copy', strategy: 'Estrategia', revision: 'Revisión',
};

const FORMAT_WORDS: Record<string, TaskFormat> = {
  reel: 'reel', reels: 'reel', historia: 'story', historias: 'story', story: 'story', stories: 'story',
  carrusel: 'carousel', carruseles: 'carousel', post: 'post', posteo: 'post', posteos: 'post', feed: 'post',
  video: 'video', videos: 'video',
};

// «REEL · …», «Idea reel — …», «Historia 30/12 · …», «HISTORIA VIDEO "…"».
const TITLE_PREFIX = /^(?:idea\s+)?(reels?|historias?|carrusel|posteo|post|video)(?:\s+video)?(?:\s+(\d{1,2}\/\d{1,2}))?\s*(?:[·—–:|-]\s*|(?=["“«]))/i;

const titleFormat = (title: string) => {
  const word = title.match(TITLE_PREFIX)?.[1];
  return word ? FORMAT_WORDS[plain(word)] : undefined;
};

export function taskFormat(task: Pick<Task, 'titulo' | 'labels' | 'task_type'>): TaskFormat | null {
  if (task.task_type && task.task_type !== 'otro') return task.task_type as TaskFormat;
  const fromTitle = titleFormat(task.titulo);
  if (fromTitle) return fromTitle;
  for (const label of task.labels || []) {
    const format = FORMAT_WORDS[plain(label)];
    if (format) return format;
  }
  return null;
}

// ------------------------------------------------------------------ Fecha

const LOCAL_PARTS = new Intl.DateTimeFormat('en-GB', {
  timeZone: TIME_ZONE, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
});

function localDateTime(iso: string): { key: string; time: string } | null {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return null;
  const part = Object.fromEntries(LOCAL_PARTS.formatToParts(date).map(({ type, value }) => [type, value]));
  return { key: `${part.year}-${part.month}-${part.day}`, time: `${part.hour}:${part.minute}` };
}

export interface TaskDates {
  /** Entrega interna. */
  due: string | null;
  /** Salida prevista, en hora de Córdoba. */
  publish: { key: string; time: string } | null;
}

export function taskDates(task: Pick<Task, 'deadline' | 'due_date' | 'planned_publish_at'>): TaskDates {
  return {
    due: (task.deadline || task.due_date || '').split('T')[0] || null,
    publish: task.planned_publish_at ? localDateTime(task.planned_publish_at) : null,
  };
}

/** Lo primero que pasa con la tarea: ordena la columna y decide su grupo. */
export function nextDateKey(task: Pick<Task, 'deadline' | 'due_date' | 'planned_publish_at'>): string | null {
  const { due, publish } = taskDates(task);
  if (due && publish) return due < publish.key ? due : publish.key;
  return due || publish?.key || null;
}

/** «Hoy», «Mañana», «Ayer», «sáb 2» en la semana próxima o «14 ene». */
export function shortDay(key: string, todayKey: string): string {
  const offset = dayNumber(key) - dayNumber(todayKey);
  if (offset === 0) return 'Hoy';
  if (offset === 1) return 'Mañana';
  if (offset === -1) return 'Ayer';
  const format = (options: Intl.DateTimeFormatOptions) =>
    new Date(`${key}T12:00:00Z`).toLocaleDateString('es-AR', { ...options, timeZone: 'UTC' });
  if (offset > 1 && offset < 7) return `${format({ weekday: 'short' }).replace('.', '')} ${Number(key.slice(8))}`;
  return format({ day: 'numeric', month: 'short' });
}

export type DateGroup = 'late' | 'today' | 'week' | 'later' | 'none';

export const GROUP_LABELS: Record<DateGroup, string> = {
  late: 'Atrasadas', today: 'Hoy', week: 'Próximos 7 días', later: 'Más adelante', none: 'Sin fecha',
};

export function dateGroup(task: Task, todayKey: string): DateGroup {
  const key = nextDateKey(task);
  if (!key) return 'none';
  const offset = dayNumber(key) - dayNumber(todayKey);
  if (offset < 0) return 'late';
  if (offset === 0) return 'today';
  return offset <= 7 ? 'week' : 'later';
}

// ------------------------------------------------------- Título y etiquetas

/** El título sin lo que la tarjeta ya dice aparte: el formato y la fecha. */
export function cardTitle(task: Task): string {
  const { due, publish } = taskDates(task);
  const shown = [due, publish?.key].filter(Boolean).map((key) => Number(key!.slice(8)) * 100 + Number(key!.slice(5, 7)));
  const isShown = (date: string) => {
    const [day, month] = date.split('/').map(Number);
    return shown.includes(day * 100 + month);
  };

  let title = task.titulo.trim();
  const prefix = title.match(TITLE_PREFIX);
  // Si la fecha del título no coincide con la de la tarea, se deja a la vista.
  if (prefix && titleFormat(title) === taskFormat(task) && (!prefix[2] || isShown(prefix[2]))) {
    title = title.slice(prefix[0].length);
  }
  const suffix = title.match(/\s*\((\d{1,2}\/\d{1,2})\)$/);
  if (suffix && isShown(suffix[1])) title = title.slice(0, -suffix[0].length);
  const quoted = title.match(/^["“«]([^"“”«»]+)["”»]$/);
  if (quoted) title = quoted[1];
  title = title.trim();
  return title ? title[0].toLocaleUpperCase('es-AR') + title.slice(1) : task.titulo;
}

const MONTHS = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];

/** Etiquetas que agregan algo: sin el formato ni el mes que ya se ven. */
export function cardLabels(task: Task): string[] {
  const format = taskFormat(task);
  const { due, publish } = taskDates(task);
  const months = [due, publish?.key].filter(Boolean).map((key) => MONTHS[Number(key!.slice(5, 7)) - 1]);
  return (task.labels || []).filter((label) => {
    const word = plain(label);
    return word && !(format && FORMAT_WORDS[word] === format) && !months.includes(word);
  });
}

/** «EN EDICION» → «En edición». Solo cambia cómo se ve; el nombre guardado no se toca. */
export function columnLabel(name: string): string {
  if (name.length <= 3 || name !== name.toLocaleUpperCase('es-AR')) return name;
  const lower = name.toLocaleLowerCase('es-AR').replace(/([cs])ion(?!\p{L})/gu, '$1ión');
  return lower[0].toLocaleUpperCase('es-AR') + lower.slice(1);
}

// ---------------------------------------------------------------- Revisión

export type ReviewState = 'changes' | 'pending' | 'approved' | null;

export function reviewState(task: Task): ReviewState {
  const assets = task.assets || [];
  if (assets.some((asset) => asset.approval_status === 'changes_requested')) return 'changes';
  if (assets.some((asset) => asset.approval_status === 'pending_review')) return 'pending';
  const approved = ['approved_internal', 'approved_final', 'published'];
  return assets.length > 0 && assets.every((asset) => approved.includes(asset.approval_status)) ? 'approved' : null;
}

// ----------------------------------------------------------------- Filtros

export type BoardFocus = 'late' | 'soon' | 'review';
export const UNASSIGNED = 'none';

export interface BoardFilter {
  text: string;
  focus: BoardFocus | null;
  format: TaskFormat | null;
  /** Id de la persona, o UNASSIGNED. */
  person: string | null;
}

export const EMPTY_FILTER: BoardFilter = { text: '', focus: null, format: null, person: null };

export const isFiltering = (filter: BoardFilter) =>
  Boolean(filter.text.trim() || filter.focus || filter.format || filter.person);

export function matchesFocus(task: Task, focus: BoardFocus, todayKey: string): boolean {
  if (task.completed) return false;
  if (focus === 'review') return ['changes', 'pending'].includes(reviewState(task) || '');
  const group = dateGroup(task, todayKey);
  return focus === 'late' ? group === 'late' : group === 'today' || group === 'week';
}

export function matchesFilter(task: Task, filter: BoardFilter, todayKey: string): boolean {
  if (filter.focus && !matchesFocus(task, filter.focus, todayKey)) return false;
  if (filter.format && taskFormat(task) !== filter.format) return false;
  if (filter.person && (task.assignee_id || UNASSIGNED) !== filter.person) return false;
  const words = plain(filter.text).split(/\s+/).filter(Boolean);
  if (words.length === 0) return true;
  const haystack = plain([task.titulo, ...(task.labels || []), task.descripcion || ''].join(' '));
  return words.every((word) => haystack.includes(word));
}
