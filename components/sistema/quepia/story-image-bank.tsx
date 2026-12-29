"use client"
import Image from "next/image"
import { useEffect, useState } from "react"
import type { StoryReference } from "@/lib/ai/story-references"
import { Loading } from "@/components/sistema/ui"
import { cn } from "@/lib/sistema/utils"

export function StoryImageBank({ projectId, selected = [], maxSelected = 4, onToggle }: {
  projectId: string; selected?: string[]; maxSelected?: number; onToggle?: (reference: StoryReference, checked: boolean) => void
}) {
  const [items,setItems]=useState<StoryReference[]>([])
  const [error,setError]=useState("")
  const [loading,setLoading]=useState(true)
  useEffect(()=>{
    const abort=new AbortController()
    setLoading(true);setError("")
    fetch(`/api/ai/stories/references?projectId=${projectId}`,{signal:abort.signal}).then(async response=>{
      const data=await response.json()
      if(!response.ok) throw new Error(data.error)
      setItems(data.references)
    }).catch(err=>{if(!abort.signal.aborted)setError(err.message)}).finally(()=>{if(!abort.signal.aborted)setLoading(false)})
    return ()=>abort.abort()
  },[projectId])

  if (loading) return <Loading label="Cargando banco de imágenes" />
  if (error) return <p role="alert" className="text-[13px] text-sys-danger">{error}</p>
  if (!items.length) return <p className="max-w-[65ch] text-[13px] text-sys-dim">No hay fotos todavía. Subilas a las tareas o vinculá una carpeta de Drive en las referencias del brief con la nota «Banco de imágenes».</p>

  return (
    <ul className="grid max-h-80 grid-cols-3 gap-2 overflow-y-auto p-0.5 sm:grid-cols-5">
      {items.map((item) => {
        const key = `${item.source}:${item.id}`
        const checked = selected.includes(key)
        const disabled = !checked && selected.length >= maxSelected
        const Tile = onToggle ? "label" : "div"
        return (
          <li key={key} className="min-w-0">
            <Tile className={cn("block", onToggle && (disabled ? "cursor-not-allowed opacity-50" : "cursor-pointer"))}>
              <span className={cn("relative block aspect-square overflow-hidden rounded-md bg-sys-column", checked && "ring-2 ring-sys-accent")}>
                <Image unoptimized fill sizes="140px" loading="lazy" className="object-contain" src={item.previewUrl || `/api/ai/stories/references?projectId=${projectId}&source=${item.source}&id=${item.id}`} alt={item.name} />
                {onToggle && <input aria-label={`Usar ${item.name}`} type="checkbox" className="absolute left-2 top-2 h-4 w-4 accent-sys-accent" checked={checked} disabled={disabled} onChange={(event) => onToggle(item, event.target.checked)} />}
              </span>
              <span className="mt-1 block truncate text-[12px] text-sys-soft" title={item.name}>{item.name}</span>
              <span className="block text-[11px] text-sys-dim">{item.source === "drive" ? "Drive" : "Proyecto"}</span>
            </Tile>
          </li>
        )
      })}
    </ul>
  )
}
