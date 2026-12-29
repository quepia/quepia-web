"use client"

import { useState, useRef } from "react"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { useToast } from "@/components/ui/toast-provider"
import { uploadImage } from "@/lib/storage"
import {
    Loader2,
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
    { id: "globe", icon: Globe, label: "Global" },
    { id: "laptop", icon: Laptop, label: "Laptop" },
    { id: "megaphone", icon: Megaphone, label: "Marketing" },
    { id: "camera", icon: Camera, label: "Foto" },
    { id: "pen-tool", icon: PenTool, label: "Diseño" },
    { id: "music", icon: Music, label: "Música" },
    { id: "video", icon: Video, label: "Video" },
    { id: "code", icon: Code, label: "Código" },
    { id: "type", icon: Type, label: "Texto" },
]

export function LogoPicker({ currentLogo, currentIcon, onLogoChange, onIconChange }: LogoPickerProps) {
    const { toast } = useToast()
    const [url, setUrl] = useState("")
    const [uploading, setUploading] = useState(false)
    const [activeTab, setActiveTab] = useState(currentLogo ? "image" : "icon")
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
        <div className="space-y-4">
            <Tabs value={activeTab} onValueChange={setActiveTab} className="w-full">
                <TabsList className="grid w-full grid-cols-2 bg-white/5 p-1 rounded-lg pb-0">
                    <TabsTrigger
                        value="icon"
                        className="rounded-md py-2 text-sm font-medium transition-all data-[state=active]:bg-white/10 data-[state=active]:text-white data-[state=inactive]:text-white/40 hover:text-white/60"
                    >
                        Íconos
                    </TabsTrigger>
                    <TabsTrigger
                        value="image"
                        className="rounded-md py-2 text-sm font-medium transition-all data-[state=active]:bg-white/10 data-[state=active]:text-white data-[state=inactive]:text-white/40 hover:text-white/60"
                    >
                        Logo
                    </TabsTrigger>
                </TabsList>

                <TabsContent value="icon" className="mt-4">
                    <div className="grid grid-cols-4 sm:grid-cols-5 gap-2 max-h-[300px] overflow-y-auto pr-1 custom-scrollbar">
                        {ICONS.map((item) => {
                            const Icon = item.icon
                            const isSelected = !currentLogo && currentIcon === item.id
                            return (
                                <button
                                    type="button"
                                    aria-pressed={isSelected}
                                    key={item.id}
                                    onClick={() => {
                                        onIconChange(item.id)
                                        onLogoChange(null) // Clear logo when icon is selected
                                    }}
                                    className={`aspect-square p-2 rounded-xl border flex flex-col items-center justify-center gap-1.5 transition-all duration-200 group ${isSelected
                                            ? "border-quepia-cyan/60 text-white"
                                            : "border-white/5 bg-white/[0.02] text-white/40 hover:bg-white/5 hover:border-white/10 hover:text-white"
                                        }`}
                                >
                                    <Icon className={`w-5 h-5 ${isSelected ? "text-quepia-cyan" : ""}`} />
                                    <span className="text-[9px] font-medium tracking-wide">{item.label}</span>
                                </button>
                            )
                        })}
                    </div>
                </TabsContent>

                <TabsContent value="image" className="mt-4">
                    <div className="space-y-4">
                        {currentLogo ? (
                            <div className="flex items-center gap-3 rounded-lg border border-white/10 p-3">
                                {/* eslint-disable-next-line @next/next/no-img-element */}
                                <img src={currentLogo} alt="Logo actual" className="h-14 w-14 rounded object-contain" />
                                <button type="button" disabled={uploading} onClick={() => fileInputRef.current?.click()} className="min-h-10 rounded-lg border border-white/10 px-3 text-xs text-white/70 hover:bg-white/[0.06] disabled:opacity-50">
                                    {uploading ? "Subiendo…" : "Cambiar"}
                                </button>
                                <button type="button" disabled={uploading} onClick={() => onLogoChange(null)} className="min-h-10 rounded-lg px-3 text-xs text-white/50 hover:bg-white/[0.06] hover:text-white disabled:opacity-50">
                                    Quitar logo
                                </button>
                            </div>
                        ) : (
                            <button
                                type="button"
                                disabled={uploading}
                                onClick={() => fileInputRef.current?.click()}
                                className="flex min-h-20 w-full items-center justify-center gap-2 rounded-lg border border-dashed border-white/15 text-sm text-white/60 transition-colors hover:border-white/30 hover:text-white"
                            >
                                {uploading ? <Loader2 className="h-4 w-4 animate-spin" /> : <Upload className="h-4 w-4" />}
                                {uploading ? "Subiendo…" : "Subir una imagen"}
                            </button>
                        )}

                        <input
                            ref={fileInputRef}
                            type="file"
                            accept="image/*"
                            className="hidden"
                            onChange={handleFileUpload}
                        />

                        {!currentLogo && (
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
                                    className="h-10 min-w-0 flex-1 rounded-lg border border-white/10 bg-white/[0.03] px-3 text-xs text-white outline-none placeholder:text-white/35 focus:border-quepia-cyan/60"
                                />
                                <button type="button" onClick={applyUrl} disabled={!url.trim()} className="h-10 rounded-lg border border-white/10 px-3 text-xs text-white/70 hover:bg-white/[0.06] disabled:opacity-40">Usar</button>
                            </div>
                        )}
                    </div>
                </TabsContent>
            </Tabs>
        </div>
    )
}
