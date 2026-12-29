/**
 * Rango de UUID que empieza con un código corto («a1b2c3d4»). La columna es
 * uuid: no admite búsquedas de texto, pero sí comparaciones por orden.
 */
export function shortIdRange(code: string): { from: string; to: string } | null {
  const hex = code.trim().toLowerCase().replace(/-/g, "")
  if (!/^[0-9a-f]{4,32}$/.test(hex)) return null
  const uuid = (fill: string) => hex.padEnd(32, fill).replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, "$1-$2-$3-$4-$5")
  return { from: uuid("0"), to: uuid("f") }
}
