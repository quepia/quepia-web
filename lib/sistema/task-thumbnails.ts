import type { Task } from '@/types/sistema';

/**
 * Miniaturas del tablero. Regla: a un cuadro de 28 px nunca va el archivo
 * original ni un video. Si no hay miniatura generada, la tarjeta muestra un
 * ícono según el tipo.
 */

type TaskAsset = NonNullable<Task['assets']>[number];

const IMAGE_FILE = /\.(webp|jpe?g|png|gif|avif)$/i;
export const MAX_CARD_THUMBNAILS = 4;

/** Las firmas duran 48 h; se reutilizan 24 h para que el navegador aproveche su caché. */
const SIGNED_URL_REUSE_MS = 24 * 60 * 60 * 1000;
const signedUrls = new Map<string, { url: string; expiresAt: number }>();

const isPublicUrl = (value: string) => /^https?:\/\//i.test(value);

/** Devuelve la ruta de una miniatura generada, o null si lo que hay es un original o un video. */
export function safeThumbnailPath(value: unknown): string | null {
  if (typeof value !== 'string' || !value) return null;
  return IMAGE_FILE.test(value.split(/[?#]/)[0]) ? value : null;
}

function resolvedUrl(path: string | null | undefined, now: number): string | null {
  if (!path) return null;
  if (isPublicUrl(path)) return path;
  const cached = signedUrls.get(path);
  return cached && cached.expiresAt > now ? cached.url : null;
}

const youtubePath = (task: Task) => safeThumbnailPath(task.type_metadata?.youtube?.thumbnail_path);

/** Completa las miniaturas ya firmadas. Conserva la referencia si nada cambió. */
export function applyThumbnailUrls(tasks: Task[], now = Date.now()): Task[] {
  let anyChange = false;
  const next = tasks.map((task) => {
    let changed = false;
    const assets = task.assets?.map((asset): TaskAsset => {
      const url = resolvedUrl(asset.thumbnail_path, now);
      if (!url || url === asset.thumbnail_url) return asset;
      changed = true;
      return { ...asset, thumbnail_url: url };
    });
    let metadata = task.type_metadata;
    const youtubeUrl = resolvedUrl(youtubePath(task), now);
    if (youtubeUrl && metadata?.youtube?.thumbnail_url !== youtubeUrl) {
      metadata = { ...metadata, youtube: { ...metadata?.youtube, thumbnail_url: youtubeUrl } };
      changed = true;
    }
    if (!changed) return task;
    anyChange = true;
    return { ...task, assets, type_metadata: metadata };
  });
  return anyChange ? next : tasks;
}

/** Rutas privadas que la tarjeta va a mostrar y todavía no tienen una firma vigente. */
export function pendingThumbnailPaths(tasks: Task[], now = Date.now()): string[] {
  const paths = new Set<string>();
  for (const task of tasks) {
    const visible = (task.assets || []).slice(0, MAX_CARD_THUMBNAILS).map((asset) => asset.thumbnail_path);
    for (const path of [...visible, youtubePath(task)]) {
      if (path && !isPublicUrl(path) && !resolvedUrl(path, now)) paths.add(path);
    }
  }
  return [...paths];
}

export function rememberSignedUrls(urls: Record<string, string | null>, now = Date.now()) {
  for (const [path, url] of Object.entries(urls)) {
    if (typeof url === 'string' && isPublicUrl(url)) {
      signedUrls.set(path, { url, expiresAt: now + SIGNED_URL_REUSE_MS });
    }
  }
}
