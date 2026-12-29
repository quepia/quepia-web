"use client"

import { useState, useRef } from "react"
import { useToast } from "@/components/ui/toast-provider"
import { uploadImage } from "@/lib/storage"
import { cn } from "@/lib/sistema/utils"
import { Button, INPUT, Segmented } from "../ui"
import {
    Upload,
    Type,
    Briefcase,
    Building2,
    Store,
    Globe,
    Laptop,
    Megaphone,
    Camera,
    PenTool,
    Music,
    Video,
    Code
} from "lucide-react"

interface LogoPickerProps {
    currentLogo?: string | null
    currentIcon?: string | null
    onLogoChange: (url: string | null) => void
    onIconChange: (icon: string) => void
}

const ICONS = [
    { id: "briefcase", icon: Briefcase, label: "Maletín" },
    { id: "building-2", icon: Building2, label: "Edificio" },
    { id: "store", icon: Store, label: "Tienda" },
    { id: "globe", icon: Globe, label: "Mundo" },
    { id: "laptop", icon: Laptop, label: "Computadora" },
    { id: "megaphone", icon: Megaphone, label: "Megáfono" },
    { id: "camera", icon: Camera, label: "Cámara" },
    { id: "pen-tool", icon: PenTool, label: "Lapicera" },
    { id: "music", icon: Music, label: "Música" },
    { id: "video", icon: Video, label: "Video" },
    { id: "code", icon: Code, label: "Código" },
    { id: "type", icon: Type, label: "Texto" },
]

export function LogoPicker({ currentLogo, currentIcon, onLogoChange, onIconChange }: LogoPickerProps) {
    const { toast } = useToast()
    const [url, setUrl] = useState("")
    const [uploading, setUploading] = useState(false)
    const [activeTab, setActiveTab] = useState<"icon" | "image">(currentLogo ? "image" : "icon")
    const fileInputRef = useRef<HTMLInputElement>(null)

    const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
        const file = e.target.files?.[0]
        if (!file) return

        setUploading(true)
        try {
            const url = await uploadImage(file, "logos")
            onLogoChange(url)
        } catch (error) {
            console.error("Error uploading logo:", error)
            toast({ title: "No se pudo subir el logo", description: "Revisá la conexión y que el archivo sea una imagen.", variant: "error" })
        } finally {
            // Permite volver a elegir el mismo archivo.
            e.target.value = ""
            setUploading(false)
        }
    }

    const applyUrl = () => {
        const value = url.trim()
        if (!value) return
        if (!URL.canParse(value) || !/^https?:$/.test(new URL(value).protocol)) {
            toast({ title: "Ese enlace no es válido", description: "Tiene que empezar con https://", variant: "warning" })
            return
        }
        onLogoChange(value)
        setUrl("")
    }

    return (
        <div>
            <div className="mb-2 flex items-center justify-between gap-3">
                <span className="text-[12px] text-sys-dim">Imagen</span>
                <Segmented
                    label="Imagen"
                    items={[{ id: "icon", label: "Ícono" }, { id: "image", label: "Logo" }]}
                    value={activeTab}
                    onChange={setActiveTab}
                />
            </div>

            {activeTab === "icon" ? (
                <div className="grid grid-cols-6 gap-1">
                    {ICONS.map((item) => {
                        const Icon = item.icon
                        const isSelected = !currentLogo && currentIcon === item.id
                        return (
                            <button
                                type="button"
                                aria-pressed={isSelected}
                                aria-label={item.label}
                                title={item.label}
                                key={item.id}
                                onClick={() => {
                                    onIconChange(item.id)
                                    onLogoChange(null) // Clear logo when icon is selected
                                }}
                                className={cn(
                                    "flex h-10 items-center justify-center rounded-md border transition-colors",
                                    isSelected ? "border-sys-accent text-sys-strong" : "border-transparent text-sys-dim hover:bg-sys-line/60 hover:text-sys-strong",
                                )}
                            >
                                <Icon className="h-4 w-4" />
                            </button>
                        )
                    })}
                </div>
            ) : (
                <div className="space-y-2">
                    {currentLogo ? (
                        <div className="flex flex-wrap items-center gap-2">
                            {/* eslint-disable-next-line @next/next/no-img-element */}
                            <img src={currentLogo} alt="Logo actual" className="mr-1 h-12 w-12 rounded object-contain" />
                            <Button loading={uploading} onClick={() => fileInputRef.current?.click()}>{uploading ? "Subiendo…" : "Cambiar"}</Button>
                            <Button variant="ghost" disabled={uploading} onClick={() => onLogoChange(null)}>Quitar logo</Button>
                        </div>
                    ) : (
                        <>
                            <Button className="w-full" loading={uploading} onClick={() => fileInputRef.current?.click()}>
                                {!uploading && <Upload className="h-3.5 w-3.5" />}
                                {uploading ? "Subiendo…" : "Subir una imagen"}
                            </Button>
                            <div className="flex gap-2">
                                <input
                                    type="url"
                                    value={url}
                                    onChange={(e) => setUrl(e.target.value)}
                                    onKeyDown={(e) => {
                                        if (e.key !== "Enter") return
                                        e.preventDefault()
                                        applyUrl()
                                    }}
                                    aria-label="Enlace del logo"
                                    placeholder="O pegá el enlace de la imagen"
                                    className={cn(INPUT, "min-w-0 flex-1")}
                                />
                                <Button onClick={applyUrl} disabled={!url.trim()}>Usar</Button>
                            </div>
                        </>
                    )}
                    <input ref={fileInputRef} type="file" accept="image/*" className="hidden" onChange={handleFileUpload} />
                </div>
            )}
        </div>
    )
}
