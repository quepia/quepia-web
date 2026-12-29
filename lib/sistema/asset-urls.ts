import { ASSET_SIGNED_URL_TTL, createSignedUrls, isStoragePath } from "@/lib/sistema/assets-storage"

export interface SignableVersion {
  storage_path?: string | null
  file_url?: string | null
  thumbnail_path?: string | null
  thumbnail_url?: string | null
  preview_path?: string | null
  preview_url?: string | null
}

const references = (version: SignableVersion) => ({
  storage_path: version.storage_path || version.file_url || null,
  thumbnail_path: version.thumbnail_path || version.thumbnail_url || null,
  preview_path: version.preview_path || version.preview_url || null,
})

/** Firma todas las rutas privadas de una lista con un solo pedido al almacenamiento. */
export async function signVersions<T extends SignableVersion>(versions: T[]) {
  const paths = versions
    .flatMap((version) => Object.values(references(version)))
    .filter((path): path is string => isStoragePath(path))
  const signed = new Map((await createSignedUrls(paths, ASSET_SIGNED_URL_TTL)).map(({ path, url }) => [path, url]))
  const resolve = (path: string | null) => path && isStoragePath(path) ? signed.get(path) : path

  return versions.map((version) => {
    const refs = references(version)
    return {
      ...version,
      ...refs,
      file_url: resolve(refs.storage_path) || version.file_url,
      thumbnail_url: resolve(refs.thumbnail_path) || version.thumbnail_url,
      preview_url: resolve(refs.preview_path) || version.preview_url,
    }
  })
}
