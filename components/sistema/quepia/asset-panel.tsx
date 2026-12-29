"use client"

import { useEffect, useState, useRef, type ReactNode } from "react"
import {
  Plus,
  Upload,
  Image as ImageIcon,
  ChevronDown,
  ChevronRight,
  Trash2,
  ExternalLink,
  Loader2,
  Eye,
  CloudUpload,
  Ban,
  RotateCcw,
  Layers,
  Film,
  Folder,
  GripVertical,
  Pencil,
  PlusCircle,
  Check,
  X,
  Mail,
  Send,
  Sparkles,
} from "lucide-react"
import { cn } from "@/lib/sistema/utils"
import { currentVersionOf, useAssets } from "@/lib/sistema/hooks/useAssets"
import type { AssetWithVersions, ApprovalStatus } from "@/types/sistema"
import { APPROVAL_STATUS_LABELS } from "@/types/sistema"
import { AssetDetailModal } from "./asset-detail-modal"
import { uploadAssetFile, planCarousel, uploadReelFile, uploadReelFileToDrive, createReelFromLink, createDriveFolderFromLink, type UploadProgressUpdate } from "@/lib/sistema/asset-upload"
import { renameCarouselAssets, deleteCarouselGroup, getNextGroupOrder } from "@/lib/sistema/actions/assets"
import { notifyClientAssetDeliveryBatch, sendTaskAssetsToTelegram } from "@/lib/sistema/actions/notifications"
import { useToast } from "@/components/ui/toast-provider"
import { useConfirm } from "@/components/ui/confirm-provider"
import { ClientNotificationScheduler } from "./client-notification-scheduler"
import { CreativeAIStudioModal } from "./creative-ai-studio-modal"

const STATUS_TONE: Record<ApprovalStatus, string> = {
  pending_review: "rgb(var(--sys-warn))",
  changes_requested: "rgb(var(--sys-danger))",
  approved_internal: "rgb(var(--sys-soft))",
  approved_final: "rgb(var(--sys-ok))",
  published: "rgb(var(--sys-dim))",
}

interface DeliveryNotificationWarning {
  message: string
  details: string[]
}

type DeliveryBatchResult = Awaited<ReturnType<typeof notifyClientAssetDeliveryBatch>>
type TelegramBatchResult = Awaited<ReturnType<typeof sendTaskAssetsToTelegram>>

interface AssetPanelProps {
  taskId: string
  projectId: string
  userId: string
  /** Cambia cuando otra parte de la ficha modificó los archivos (por ejemplo, la portada). */
  refreshKey?: number
  // Optional: keep it if parent wants to know, but we use local state for modal
  onOpenAssetDetail?: (asset: AssetWithVersions, versionId?: string) => void
}

function formatNotificationError(error: string) {
  const trimmed = error.trim()
  const failedMatch = trimmed.match(/^Failed to send to\s+(.+?):\s+(.+)$/i)
  if (failedMatch) {
    return `${failedMatch[1]}: ${failedMatch[2]}`
  }

  if (/has invalid delivery email/i.test(trimmed)) {
    return "Hay un acceso con email de entrega inválido."
  }

  const accessMatch = trimmed.match(/^Access\s+([a-f0-9-]+):\s+(.+)$/i)
  if (accessMatch) {
    return `Acceso ${accessMatch[1].slice(0, 8)}: ${accessMatch[2]}`
  }

  return trimmed
}

function buildDeliveryFailureMessage(result: DeliveryBatchResult) {
  const parts: string[] = []

  if (result.failed > 0) {
    parts.push(`${result.failed} aviso(s) por email fallaron`)
  }

  if (result.telegram_failed > 0) {
    parts.push(`${result.telegram_failed} aviso(s) por Telegram fallaron`)
  }

  if (result.drive_backup_failed > 0) {
    parts.push(`${result.drive_backup_failed} copia(s) en Drive fallaron`)
  }

  return parts.length > 0 ? `${parts.join(" y ")}.` : "La notificación no se pudo completar."
}

function buildDeliveryWarningMessage(result: DeliveryBatchResult) {
  const parts: string[] = []

  if (result.skipped > 0) {
    parts.push(`${result.skipped} acceso(s) quedaron sin aviso porque no tienen un email válido o ya expiraron`)
  }

  if (result.drive_backup_failed > 0) {
    parts.push(`${result.drive_backup_failed} archivo(s) no se pudieron copiar a Drive`)
  }

  return parts.length > 0 ? `${parts.join(". ")}.` : "La notificación se envió con advertencias."
}

function buildDeliverySuccessDescription(result: DeliveryBatchResult) {
  const parts: string[] = []

  if (result.sent > 0) {
    parts.push(`${result.sent} email(s)`)
  }

  if (result.telegram_sent > 0) {
    parts.push(`${result.telegram_sent} aviso(s) por Telegram`)
  }

  if (result.drive_backup_created > 0) {
    parts.push(`${result.drive_backup_created} copia(s) en Drive`)
  }

  const folderHint = result.drive_month_folder_link ? " Carpeta mensual lista en Drive." : ""

  return parts.length > 0
    ? `Se enviaron ${parts.join(", ")}.${folderHint}`
    : "La notificación se procesó correctamente."
}

function buildTelegramFailureMessage(result: TelegramBatchResult) {
  return result.failed > 0
    ? `${result.failed} archivo(s) no pudieron enviarse a Telegram.`
    : "No se pudieron enviar los archivos a Telegram."
}

function buildTelegramWarningMessage(result: TelegramBatchResult) {
  return result.link_fallbacks > 0
    ? `${result.link_fallbacks} archivo(s) se enviaron a Telegram como enlace.`
    : "El envío a Telegram se completó con advertencias."
}

function buildTelegramSuccessDescription(result: TelegramBatchResult) {
  const parts: string[] = []

  if (result.sent > 0) {
    parts.push(`${result.sent} archivo(s) completos`)
  }

  if (result.link_fallbacks > 0) {
    parts.push(`${result.link_fallbacks} link(s)`)
  }

  return parts.length > 0
    ? `Se enviaron ${parts.join(", ")} a Telegram.`
    : "Los archivos se enviaron a Telegram."
}

/** Las referencias internas y lo que se le retiró al cliente no se entregan. */
function isDeliverableAsset(asset: AssetWithVersions) {
  return !asset.is_reference && !asset.access_revoked && Boolean(currentVersionOf(asset))
}

function hasPendingLatestVersion(asset: AssetWithVersions) {
  return isDeliverableAsset(asset) && !currentVersionOf(asset)?.notified_at
}

const carouselBaseName = (name: string) => name.replace(/\s*\(\d+\/\d+\)\s*$/, "")

type UploadRun = (onProgress: (update: UploadProgressUpdate) => void) => Promise<unknown>

export function AssetPanel({ taskId, projectId, userId, refreshKey = 0, onOpenAssetDetail }: AssetPanelProps) {
  const { toast } = useToast()
  const { confirm } = useConfirm()
  const { assets, loading, error: loadError, updateApprovalStatus, setAccessRevoked, setReference, reorderCarousel, deleteAsset, refresh } = useAssets(taskId)
  const [failedUploads, setFailedUploads] = useState<Record<string, () => void>>({})
  const [managedSlideId, setManagedSlideId] = useState<string | null>(null)
  useEffect(() => { if (refreshKey > 0) void refresh() }, [refresh, refreshKey])
  const [isAdding, setIsAdding] = useState(false)
  const [uploadMode, setUploadMode] = useState<'single' | 'carousel' | 'reel' | 'folder'>('single')
  const [carouselName, setCarouselName] = useState("")
  const [expandedAsset, setExpandedAsset] = useState<string | null>(null)
  const [uploadingVersion, setUploadingVersion] = useState<string | null>(null)
  const [versionNotes, setVersionNotes] = useState("")
  const [uploadQueue, setUploadQueue] = useState<UploadProgressUpdate[]>([])
  const [isDragOver, setIsDragOver] = useState(false)
  const [reelInputMode, setReelInputMode] = useState<"file" | "drive" | "link">("drive")
  const [reelExternalUrl, setReelExternalUrl] = useState("")
  const [draggedItemId, setDraggedItemId] = useState<string | null>(null)
  const [dragOverItemId, setDragOverItemId] = useState<string | null>(null)
  const [editingCarouselId, setEditingCarouselId] = useState<string | null>(null)
  const [editingCarouselName, setEditingCarouselName] = useState("")
  const [addingSlidesToGroup, setAddingSlidesToGroup] = useState<string | null>(null)
  const [deliveryNotificationWarning, setDeliveryNotificationWarning] = useState<DeliveryNotificationWarning | null>(null)
  const [isSendingDeliveryNotification, setIsSendingDeliveryNotification] = useState(false)
  const [isSendingTelegramAssets, setIsSendingTelegramAssets] = useState(false)
  const [showCreativeStudio, setShowCreativeStudio] = useState(false)
  const [creativeStudioAssetId, setCreativeStudioAssetId] = useState<string | null>(null)
  const carouselFileInputRef = useRef<HTMLInputElement>(null)

  const fileInputRef = useRef<HTMLInputElement>(null)
  const versionFileRef = useRef<HTMLInputElement>(null)

  // Asset Detail Modal State
  const [detailAssetId, setDetailAssetId] = useState<string | null>(null)
  const selectedAssetForDetail = assets.find((asset) => asset.id === detailAssetId)
  const [selectedVersionForDetail, setSelectedVersionForDetail] = useState<string | undefined>(undefined)

  const handleOpenAssetDetail = (asset: AssetWithVersions, versionId?: string) => {
    setDetailAssetId(asset.id)
    setSelectedVersionForDetail(versionId)
    onOpenAssetDetail?.(asset, versionId)
  }

  const updateUploadQueue = (update: UploadProgressUpdate) => {
    setUploadQueue((prev) => {
      const idx = prev.findIndex((u) => u.id === update.id)
      if (idx === -1) return [...prev, update]
      const next = [...prev]
      next[idx] = { ...next[idx], ...update }
      return next
    })
  }

  const dropUploadRow = (id: string) => {
    setUploadQueue((prev) => prev.filter((row) => row.id !== id))
    setFailedUploads((prev) => {
      const next = { ...prev }
      delete next[id]
      return next
    })
  }

  /** Cada archivo falla y se reintenta por separado, sin repetir los que ya subieron. */
  const runUpload = async (fileName: string, run: UploadRun): Promise<boolean> => {
    let uploadId = ""
    try {
      await run((update) => {
        uploadId = update.id
        updateUploadQueue(update)
      })
      setTimeout(() => dropUploadRow(uploadId), 4000)
      return true
    } catch (error) {
      const id = uploadId || crypto.randomUUID()
      updateUploadQueue({
        id,
        fileName,
        percent: 0,
        stage: "error",
        message: error instanceof Error ? error.message : "No se pudo subir el archivo.",
      })
      setFailedUploads((prev) => ({
        ...prev,
        [id]: () => {
          dropUploadRow(id)
          void runUpload(fileName, run).then((uploaded) => { if (uploaded) void refresh() })
        },
      }))
      return false
    }
  }

  const report = (title: string, result: { success: boolean; error?: string }) => {
    if (!result.success) toast({ title, description: result.error || "Probá de nuevo en un momento.", variant: "error" })
    return result.success
  }

  const handleRenameCarousel = async (groupId: string) => {
    const name = editingCarouselName.trim()
    if (!name) return
    const result = await renameCarouselAssets(groupId, name).catch(() => ({ success: false, error: undefined }))
    if (report("No se pudo cambiar el nombre", result)) setEditingCarouselId(null)
    await refresh()
  }

  const handleReorder = async (groupId: string, items: AssetWithVersions[], fromId: string, toIndex: number) => {
    const order = items.map((item) => item.id)
    const fromIndex = order.indexOf(fromId)
    if (fromIndex === -1 || toIndex < 0 || toIndex >= order.length || fromIndex === toIndex) return
    order.splice(fromIndex, 1)
    order.splice(toIndex, 0, fromId)
    report("No se guardó el orden", await reorderCarousel(groupId, order))
  }

  const notifyDeliveryBatch = async (uploadedAssetIds: string[], mode: "new_asset" | "new_version" | "mixed" | "manual") => {
    const uniqueAssetIds = Array.from(new Set(uploadedAssetIds.filter(Boolean)))
    if (!uniqueAssetIds.length) {
      return {
        success: false,
        sent: 0,
        failed: 0,
        skipped: 0,
        pending_assets: 0,
        telegram_sent: 0,
        telegram_link_fallbacks: 0,
        telegram_failed: 0,
        drive_backup_created: 0,
        drive_backup_failed: 0,
        drive_month_folder_link: null,
        errors: ["No assets available to notify."],
      }
    }

    const result = await notifyClientAssetDeliveryBatch({
      projectId,
      taskId,
      actorUserId: userId,
      uploadedAssetIds: uniqueAssetIds,
      mode,
    })

    if (!result.success || result.failed > 0 || result.telegram_failed > 0) {
      setDeliveryNotificationWarning(
        {
          message: buildDeliveryFailureMessage(result),
          details: result.errors.map(formatNotificationError),
        }
      )
      return result
    }

    if (result.skipped > 0 || result.telegram_link_fallbacks > 0 || result.drive_backup_failed > 0) {
      setDeliveryNotificationWarning(
        {
          message: buildDeliveryWarningMessage(result),
          details: result.errors.map(formatNotificationError),
        }
      )
      return result
    }

    setDeliveryNotificationWarning(null)
    return result
  }

  const handleNotifyClient = async () => {
    const notifiableAssetIds = Array.from(new Set(assets.filter(hasPendingLatestVersion).map((asset) => asset.id)))

    if (notifiableAssetIds.length === 0) {
      toast({
        title: "No hay entregas nuevas para avisar",
        description: "La última versión de las entregas de esta tarea ya fue avisada al cliente.",
        variant: "warning",
      })
      return
    }

    setIsSendingDeliveryNotification(true)
    setDeliveryNotificationWarning(null)

    try {
      const result = await notifyDeliveryBatch(notifiableAssetIds, "manual")

      if (result.sent > 0) {
        await refresh()
      }

      if (!result.success || result.failed > 0 || result.telegram_failed > 0) {
        toast({
          title: "Hubo errores al notificar",
          description: buildDeliveryFailureMessage(result),
          variant: "error",
        })
        return
      }

      if (result.pending_assets === 0) {
        toast({
          title: "No hay entregas nuevas para avisar",
          description: "La última versión de las entregas de esta tarea ya fue avisada al cliente.",
          variant: "warning",
        })
        return
      }

      if (result.skipped > 0 || result.telegram_link_fallbacks > 0 || result.drive_backup_failed > 0) {
        toast({
          title: "Notificación enviada con advertencias",
          description: buildDeliveryWarningMessage(result),
          variant: "warning",
        })
        return
      }

      if (result.sent === 0) {
        toast({
          title: "No hay accesos habilitados para notificar",
          description: "Revisá el Perfil del cliente y activá al menos un acceso con email válido.",
          variant: "warning",
        })
        return
      }

      toast({
        title: "Cliente notificado",
        description: buildDeliverySuccessDescription(result),
        variant: "success",
      })
    } catch (error) {
      console.error("Error notifying client delivery:", error)
      toast({
        title: "No se pudo notificar al cliente",
        description: error instanceof Error ? error.message : "Ocurrió un error inesperado.",
        variant: "error",
      })
    } finally {
      setIsSendingDeliveryNotification(false)
    }
  }

  const handleSendAssetsToTelegram = async () => {
    const assetIds = Array.from(new Set(
      assets
        .filter(isDeliverableAsset)
        .map((asset) => asset.id)
    ))

    if (assetIds.length === 0) {
      toast({
        title: "No hay entregas para enviar",
        description: "Subí al menos un archivo que no sea referencia interna.",
        variant: "warning",
      })
      return
    }

    setIsSendingTelegramAssets(true)
    setDeliveryNotificationWarning(null)

    try {
      const result = await sendTaskAssetsToTelegram({
        projectId,
        taskId,
        actorUserId: userId,
        assetIds,
      })

      if (!result.success || result.failed > 0) {
        setDeliveryNotificationWarning({
          message: buildTelegramFailureMessage(result),
          details: result.errors.map(formatNotificationError),
        })
        toast({
          title: "Hubo errores al enviar a Telegram",
          description: buildTelegramFailureMessage(result),
          variant: "error",
        })
        return
      }

      if (result.link_fallbacks > 0) {
        setDeliveryNotificationWarning({
          message: buildTelegramWarningMessage(result),
          details: result.errors.map(formatNotificationError),
        })
        toast({
          title: "Archivos enviados con advertencias",
          description: buildTelegramWarningMessage(result),
          variant: "warning",
        })
        return
      }

      setDeliveryNotificationWarning(null)
      toast({
        title: "Archivos enviados a Telegram",
        description: buildTelegramSuccessDescription(result),
        variant: "success",
      })
    } catch (error) {
      console.error("Error sending task assets to Telegram:", error)
      toast({
        title: "No se pudieron enviar los archivos a Telegram",
        description: error instanceof Error ? error.message : "Ocurrió un error inesperado.",
        variant: "error",
      })
    } finally {
      setIsSendingTelegramAssets(false)
    }
  }

  const handleFilesUpload = async (files: FileList | File[]) => {
    const list = Array.from(files || [])
    if (list.length === 0) return

    const mode = uploadMode
    if (mode === 'folder') return
    if (mode === 'reel' && reelInputMode === 'link') return

    setIsAdding(false)

    if (mode === 'carousel' && list.length >= 2) {
      const { groupId, driveSubfolderName, items } = planCarousel(list, carouselName)
      setCarouselName("")
      for (const item of items) {
        await runUpload(item.file.name, (onProgress) => uploadAssetFile({
          ...item,
          taskId,
          projectId,
          userId,
          assetType: "carousel",
          groupId,
          driveSubfolderName,
          notes: "Carrusel subido directamente a Google Drive",
          onProgress,
        }))
      }
    } else if (mode === 'reel') {
      const videoFile = list.find(f => f.type.startsWith('video/'))
      if (!videoFile) {
        toast({ title: "Elegí un video", description: "El reel tiene que ser MP4, MOV o WEBM.", variant: "warning" })
        return
      }
      const uploadReel = reelInputMode === "drive" ? uploadReelFileToDrive : uploadReelFile
      const reelName = carouselName.trim() || undefined
      setCarouselName("")
      await runUpload(videoFile.name, (onProgress) => uploadReel({ file: videoFile, taskId, projectId, userId, reelName, onProgress }))
    } else {
      for (const file of list) {
        await runUpload(file.name, (onProgress) => uploadAssetFile({ file, taskId, projectId, userId, onProgress }))
      }
    }

    await refresh()
  }

  const handleCreateReelFromLink = async () => {
    const externalUrl = reelExternalUrl.trim()
    if (!externalUrl) {
      updateUploadQueue({
        id: `reel-link-${Date.now()}`,
        fileName: "Reel por link",
        percent: 0,
        stage: "error",
        message: "Pegá un link para crear el reel",
      })
      return
    }

    setIsAdding(false)

    const name = carouselName.trim() || undefined
    await runUpload(name || "Reel por link", (onProgress) => createReelFromLink({ reelUrl: externalUrl, taskId, projectId, userId, reelName: name, onProgress }))

    setCarouselName("")
    setReelExternalUrl("")
    setReelInputMode("drive")

    await refresh()
  }

  const handleCreateFolderFromLink = async () => {
    const externalUrl = reelExternalUrl.trim()
    if (!externalUrl) {
      updateUploadQueue({
        id: `folder-link-${Date.now()}`,
        fileName: "Carpeta de Drive",
        percent: 0,
        stage: "error",
        message: "Pegá el link de la carpeta",
      })
      return
    }

    setIsAdding(false)

    const name = carouselName.trim() || undefined
    await runUpload(name || "Carpeta de Drive", (onProgress) => createDriveFolderFromLink({ folderUrl: externalUrl, taskId, projectId, userId, folderName: name, onProgress }))

    setCarouselName("")
    setReelExternalUrl("")

    await refresh()
  }

  const handleAddVersion = async (assetId: string, currentVersion: number) => {
    const file = versionFileRef.current?.files?.[0]
    if (!file) return
    const notes = versionNotes.trim() || null
    setUploadingVersion(null)
    setVersionNotes("")
    await runUpload(file.name, (onProgress) => uploadAssetFile({
      file, taskId, projectId, userId, assetId, currentVersion, notes, onProgress,
    }))
    await refresh()
  }

  // Add slides to an existing carousel
  const handleAddSlidesToCarousel = async (files: FileList | File[], groupId: string) => {
    const list = Array.from(files || [])
    if (list.length === 0) return

    const startOrder = await getNextGroupOrder(groupId)
    for (const [index, file] of list.entries()) {
      await runUpload(file.name, (onProgress) => uploadAssetFile({
        file, taskId, projectId, userId, assetType: "carousel", groupId, groupOrder: startOrder + index, onProgress,
      }))
    }

    setAddingSlidesToGroup(null)
    await refresh()
  }

  const statusTransitions: Record<ApprovalStatus, ApprovalStatus[]> = {
    pending_review: ['changes_requested', 'approved_internal'],
    changes_requested: ['pending_review', 'approved_internal'],
    approved_internal: ['changes_requested', 'approved_final'],
    approved_final: ['changes_requested', 'published'],
    // Vuelve a «Aprobado final» si se marcó por error.
    published: ['approved_final'],
  }
  const isReelLinkMode = uploadMode === "reel" && reelInputMode === "link"
  const isFolderLinkMode = uploadMode === "folder"
  const isLinkMode = isReelLinkMode || isFolderLinkMode
  const notifiableAssetCount = assets.filter(hasPendingLatestVersion).length
  const telegramEligibleAssetCount = assets.filter(isDeliverableAsset).length

  if (loading) {
    return (
      <div className="py-4 flex justify-center">
        <Loader2 className="h-4 w-4 animate-spin text-sys-dim" />
      </div>
    )
  }

  if (loadError && assets.length === 0) {
    return (
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-sys-dim">
        <span>No se pudieron cargar los archivos: {loadError}</span>
        <button type="button" onClick={() => void refresh()} className="text-sys-accent hover:underline">Reintentar</button>
      </div>
    )
  }

  /** Estado, acceso, versiones y acciones de un archivo suelto o de una pieza de carrusel. */
  const renderAssetControls = (asset: AssetWithVersions): ReactNode => {
    const nextStatuses = statusTransitions[asset.approval_status]
    return (
      <>
      {/* Status transitions */}
      {nextStatuses.length > 0 && (
        <div className="flex flex-wrap gap-1.5">
          {nextStatuses.map((status) => (
            <button
              key={status}
              onClick={async () => { report("No se cambió el estado", await updateApprovalStatus(asset.id, status)) }}
              className="rounded-md border border-sys-line px-2 py-1 text-[11px] transition-colors hover:bg-sys-line/60"
              style={{ color: STATUS_TONE[status] }}
            >
              → {APPROVAL_STATUS_LABELS[status]}
            </button>
          ))}
        </div>
      )}

      <div className="flex items-center gap-2">
        <button
          onClick={async () => { report("No se cambió el acceso", await setAccessRevoked(asset.id, !asset.access_revoked)) }}
          className={cn(
            "text-[11px] px-2 py-1 rounded-lg border transition-colors flex items-center gap-1",
            asset.access_revoked
              ? "border-sys-ok/30 text-sys-ok bg-sys-ok/10"
              : "border-sys-danger/30 text-sys-danger bg-sys-danger/10"
          )}
        >
          {asset.access_revoked ? (
            <>
              <RotateCcw className="h-3 w-3" /> Restaurar acceso
            </>
          ) : (
            <>
              <Ban className="h-3 w-3" /> Revocar acceso
            </>
          )}
        </button>
        <button
          type="button"
          onClick={async () => { report("No se guardó el cambio", await setReference(asset.id, !asset.is_reference)) }}
          title={asset.is_reference ? "Pasa a ser una entrega que el cliente puede ver" : "El cliente deja de verlo y no se incluye en los avisos"}
          className="rounded-lg border border-sys-line px-2 py-1 text-[11px] text-sys-dim transition-colors hover:bg-sys-line/60 hover:text-sys-strong"
        >
          {asset.is_reference ? "Convertir en entrega" : "Marcar como referencia interna"}
        </button>
      </div>

      {/* Versions list */}
      <div>
        <p className="text-[11px] text-sys-dim font-semiboldr mb-1.5">Versiones</p>
        <div className="space-y-1">
          {(asset.versions || []).map((v) => (
            <div key={v.id} className="flex items-center gap-2 py-1 px-1 rounded hover:bg-sys-line/60 group">
              <span className="text-[11px] text-sys-dim w-6">v{v.version_number}</span>
              {(v.thumbnail_url || isImageUrl(v.file_url)) && (
                <div className="w-6 h-6 rounded overflow-hidden shrink-0 bg-sys-column">
                  <img src={v.thumbnail_url || v.file_url} alt="" className="w-full h-full object-cover" />
                </div>
              )}
              <span className="text-xs text-sys-soft flex-1 truncate">
                {v.notes || v.file_url.split('/').pop()}
              </span>
              <button
                onClick={(e) => { e.stopPropagation(); handleOpenAssetDetail(asset, v.id) }}
                className="opacity-0 group-hover:opacity-100 p-1 hover:bg-sys-line/60 rounded transition-all"
                title="Ver y anotar"
              >
                <Eye className="h-3 w-3 text-sys-accent" />
              </button>
              <a
                href={v.file_url}
                target="_blank"
                rel="noopener noreferrer"
                onClick={(e) => e.stopPropagation()}
                className="opacity-0 group-hover:opacity-100 p-1 hover:bg-sys-line/60 rounded transition-all"
                title="Abrir archivo"
              >
                <ExternalLink className="h-3 w-3 text-sys-dim" />
              </a>
              {v.drive_month_folder_link && (
                <a
                  href={v.drive_month_folder_link}
                  target="_blank"
                  rel="noopener noreferrer"
                  onClick={(e) => e.stopPropagation()}
                  className="opacity-0 group-hover:opacity-100 p-1 hover:bg-sys-line/60 rounded transition-all"
                  title="Abrir backup mensual en Drive"
                >
                  <CloudUpload className="h-3 w-3 text-sys-ok" />
                </a>
              )}
            </div>
          ))}
        </div>
      </div>

      {/* Upload new version */}
      {uploadingVersion === asset.id ? (
        <div className="space-y-2 pt-1">
          <input
            ref={versionFileRef}
            type="file"
            accept="image/jpeg,image/png,image/webp,image/gif,video/mp4,video/quicktime,video/webm"
            className="w-full text-xs bg-sys-column border border-sys-line rounded px-2 py-1.5 text-sys-strong placeholder:text-sys-dim outline-none focus:border-sys-accent"
          />
          <input
            type="text"
            value={versionNotes}
            onChange={(e) => setVersionNotes(e.target.value)}
            placeholder="Notas (opcional)"
            className="w-full text-xs bg-sys-column border border-sys-line rounded px-2 py-1.5 text-sys-strong placeholder:text-sys-dim outline-none focus:border-sys-accent"
            onKeyDown={(e) => { if (e.key === "Enter") handleAddVersion(asset.id, asset.current_version) }}
          />
          <div className="flex gap-2">
            <button
              onClick={() => handleAddVersion(asset.id, asset.current_version)}
              className="px-2 py-1 text-[11px] rounded bg-sys-accent text-sys-on font-medium"
            >
              Subir v{asset.current_version + 1}
            </button>
            <button onClick={() => setUploadingVersion(null)} className="text-[11px] text-sys-dim">Cancelar</button>
          </div>
        </div>
      ) : (
        <button
          onClick={() => setUploadingVersion(asset.id)}
          className="text-[11px] text-sys-accent hover:underline flex items-center gap-1"
        >
          <Upload className="h-3 w-3" /> Nueva versión
        </button>
      )}

      {/* Open detail view (annotations) */}
      <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-sys-line">
        <div className="flex items-center gap-3">
          <button
            onClick={() => handleOpenAssetDetail(asset)}
            className="text-[11px] text-sys-accent hover:underline flex items-center gap-1"
          >
            <Eye className="h-3 w-3" /> Ver y anotar
          </button>
          <button
            type="button"
            onClick={() => {
              setCreativeStudioAssetId(asset.id)
              setShowCreativeStudio(true)
            }}
            className="flex items-center gap-1 text-[11px] text-sys-soft hover:text-sys-soft"
          >
            <Sparkles className="h-3 w-3" /> Revisar con IA
          </button>
        </div>
        <button
          onClick={async () => {
            const accepted = await confirm({ title: `¿Eliminar «${asset.nombre}»?`, description: "Se borran también sus versiones y comentarios.", confirmText: "Eliminar", tone: "danger" })
            if (accepted) report("No se pudo eliminar", await deleteAsset(asset.id))
          }}
          className="text-[11px] text-sys-danger hover:text-sys-danger flex items-center gap-1"
        >
          <Trash2 className="h-3 w-3" /> Eliminar
        </button>
      </div>
      </>
    )
  }

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <h3 className="text-[13px] font-semibold text-sys-strong">Archivos</h3>
            <span className="text-[12px] tabular-nums text-sys-dim">{assets.length}</span>
          </div>
        <button
          type="button"
          onClick={() => {
            setIsAdding(true)
            fileInputRef.current?.click()
          }}
          className="flex items-center gap-1 text-xs font-medium text-sys-accent transition-opacity hover:opacity-80"
        >
          <Plus className="h-3.5 w-3.5" /> Agregar
        </button>
      </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => {
              setCreativeStudioAssetId(null)
              setShowCreativeStudio(true)
            }}
            className="flex items-center gap-1 rounded-md border border-sys-line px-2.5 py-1 text-xs text-sys-soft transition-colors hover:bg-sys-line/60"
          >
            <Sparkles className="h-3 w-3" /> Estudio IA
          </button>
          <button
            onClick={handleSendAssetsToTelegram}
            disabled={isSendingTelegramAssets || telegramEligibleAssetCount === 0}
            title={telegramEligibleAssetCount === 0 ? "Disponible cuando haya entregas" : "Enviar entregas a Telegram"}
            className={cn(
              "text-xs flex items-center gap-1 rounded-md border px-2.5 py-1 transition-colors",
              isSendingTelegramAssets || telegramEligibleAssetCount === 0
                ? "border-sys-line text-sys-dim cursor-not-allowed"
                : "border-sys-line text-sys-soft hover:bg-sys-line/60"
            )}
          >
            {isSendingTelegramAssets ? (
              <Loader2 className="h-3 w-3 animate-spin" />
            ) : (
              <Send className="h-3 w-3" />
            )}
            {isSendingTelegramAssets ? "Enviando..." : "Enviar a Telegram"}
          </button>
          <button
            onClick={handleNotifyClient}
            disabled={isSendingDeliveryNotification || notifiableAssetCount === 0}
            title={notifiableAssetCount === 0 ? "Disponible cuando haya entregas nuevas" : "Notificar al cliente"}
            className={cn(
              "text-xs flex items-center gap-1 rounded-md border px-2.5 py-1 transition-colors",
              isSendingDeliveryNotification || notifiableAssetCount === 0
                ? "border-sys-line text-sys-dim cursor-not-allowed"
                : "border-sys-line text-sys-soft hover:bg-sys-line/60"
            )}
          >
            {isSendingDeliveryNotification ? (
              <Loader2 className="h-3 w-3 animate-spin" />
            ) : (
              <Mail className="h-3 w-3" />
            )}
            {isSendingDeliveryNotification ? "Notificando..." : "Notificar cliente"}
          </button>
        </div>

      {/* Hidden input for adding slides to existing carousel */}
      <input
        ref={carouselFileInputRef}
        type="file"
        multiple
        accept="image/jpeg,image/png,image/webp,image/gif"
        className="hidden"
        onChange={(e) => {
          if (e.target.files && addingSlidesToGroup) {
            handleAddSlidesToCarousel(e.target.files, addingSlidesToGroup)
          }
          if (carouselFileInputRef.current) carouselFileInputRef.current.value = ""
        }}
      />

      <ClientNotificationScheduler
        taskId={taskId}
        projectId={projectId}
        userId={userId}
        assets={assets}
      />

      {/* Add asset form */}
      {isAdding && (
        <div
          className={cn(
            "bg-sys-column border border-dashed rounded-lg p-4 space-y-3 transition-colors",
            isDragOver && !isLinkMode ? "border-sys-accent/60 bg-sys-accent/5" : "border-sys-line"
          )}
          onDragOver={(e) => {
            e.preventDefault()
            if (isLinkMode) return
            setIsDragOver(true)
          }}
          onDragLeave={() => setIsDragOver(false)}
          onDrop={(e) => {
            e.preventDefault()
            setIsDragOver(false)
            if (isLinkMode) return
            handleFilesUpload(e.dataTransfer.files)
          }}
        >
          <input
            ref={fileInputRef}
            type="file"
            multiple={uploadMode !== 'reel'}
            accept={uploadMode === 'reel'
              ? "video/mp4,video/quicktime,video/webm"
              : uploadMode === 'carousel'
                ? "image/jpeg,image/png,image/webp,image/gif"
              : "image/jpeg,image/png,image/webp,image/gif,video/mp4,video/quicktime,video/webm"
            }
            className="hidden"
            disabled={isLinkMode}
            onChange={(e) => {
              if (isLinkMode) return
              if (e.target.files) handleFilesUpload(e.target.files)
            }}
          />

          {/* Upload mode selector */}
          <div className="flex gap-1 bg-sys-column p-0.5 rounded-lg border border-sys-line">
            {([
              { key: 'single' as const, label: 'Individual', icon: <ImageIcon className="h-3 w-3" /> },
              { key: 'carousel' as const, label: 'Carrusel', icon: <Layers className="h-3 w-3" /> },
              { key: 'reel' as const, label: 'Reel', icon: <Film className="h-3 w-3" /> },
              { key: 'folder' as const, label: 'Carpeta', icon: <Folder className="h-3 w-3" /> },
            ]).map(({ key, label, icon }) => (
              <button
                key={key}
                onClick={() => {
                  setUploadMode(key)
                  if (key === 'reel') {
                    setReelInputMode("drive")
                  } else if (key === 'folder') {
                    setReelInputMode("file")
                  } else {
                    setReelInputMode("file")
                    setReelExternalUrl("")
                  }
                }}
                className={cn(
                  "flex-1 flex items-center justify-center gap-1.5 px-2 py-1.5 text-[11px] font-medium rounded-md transition-colors",
                  uploadMode === key
                    ? "bg-sys-accent/20 text-sys-accent border border-sys-accent/30"
                    : "text-sys-dim hover:text-sys-soft"
                )}
              >
                {icon}
                {label}
              </button>
            ))}
          </div>

          {/* Reel source mode selector */}
          {uploadMode === "reel" && (
            <div className="flex gap-1 bg-sys-column p-0.5 rounded-lg border border-sys-line">
              {([
                { key: "drive" as const, label: "Subir a Drive" },
                { key: "file" as const, label: "Supabase" },
                { key: "link" as const, label: "Pegar link" },
              ]).map(({ key, label }) => (
                <button
                  key={key}
                  onClick={() => setReelInputMode(key)}
                  className={cn(
                    "flex-1 px-2 py-1.5 text-[11px] font-medium rounded-md transition-colors",
                    reelInputMode === key
                      ? "bg-sys-accent/20 text-sys-accent border border-sys-accent/30"
                      : "text-sys-dim hover:text-sys-soft"
                  )}
                >
                  {label}
                </button>
              ))}
            </div>
          )}

          {/* Name input for carousel / reel / folder */}
          {(uploadMode === 'carousel' || uploadMode === 'reel' || uploadMode === 'folder') && (
            <input
              type="text"
              value={carouselName}
              onChange={(e) => setCarouselName(e.target.value)}
              placeholder={
                uploadMode === 'carousel'
                  ? "Nombre del carrusel (opcional)"
                  : uploadMode === 'folder'
                    ? "Nombre de la carpeta (opcional)"
                    : "Nombre del reel (opcional)"
              }
              className="w-full text-xs bg-sys-column border border-sys-line rounded px-2 py-1.5 text-sys-strong placeholder:text-sys-dim outline-none focus:border-sys-accent"
            />
          )}

          {isLinkMode ? (
            <div className="space-y-2.5">
              <input
                type="url"
                value={reelExternalUrl}
                onChange={(e) => setReelExternalUrl(e.target.value)}
                placeholder={isFolderLinkMode ? "https://drive.google.com/drive/folders/..." : "https://drive.google.com/file/d/.../view"}
                className="w-full text-xs bg-sys-column border border-sys-line rounded px-2 py-1.5 text-sys-strong placeholder:text-sys-dim outline-none focus:border-sys-accent"
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault()
                    if (isFolderLinkMode) {
                      handleCreateFolderFromLink()
                    } else {
                      handleCreateReelFromLink()
                    }
                  }
                }}
              />
              <div className="flex items-center justify-between gap-2">
                <p className="text-[11px] text-sys-dim">
                  {isFolderLinkMode
                    ? "Pegá el link de una carpeta de Drive para guardarla en la tarea."
                    : "Pegá un link de Drive (u otra URL) para crear el reel sin subir archivo."}
                </p>
                <button
                  onClick={isFolderLinkMode ? handleCreateFolderFromLink : handleCreateReelFromLink}
                  className="px-3 py-1 text-xs rounded bg-sys-accent text-sys-on font-medium hover:opacity-90 shrink-0 disabled:opacity-60 disabled:cursor-not-allowed"
                  disabled={!reelExternalUrl.trim()}
                >
                  {isFolderLinkMode ? "Crear carpeta" : "Crear reel"}
                </button>
              </div>
            </div>
          ) : (
            <div className="flex items-center gap-3">
              <div className="w-9 h-9 rounded-lg bg-sys-column border border-sys-line flex items-center justify-center">
                <CloudUpload className="h-4 w-4 text-sys-accent" />
              </div>
              <div className="flex-1">
                <p className="text-sm text-sys-strong">
                  {uploadMode === 'carousel'
                    ? "Arrastrá las imágenes del carrusel"
                    : uploadMode === 'reel'
                      ? "Arrastrá el video del reel"
                      : "Arrastrá archivos aquí"}
                </p>
                <p className="text-[11px] text-sys-dim">
                  {uploadMode === 'reel'
                    ? reelInputMode === "drive"
                      ? "MP4, MOV, WEBM · se guarda directo en Drive"
                      : "MP4, MOV, WEBM (máx 100MB)"
                    : uploadMode === 'carousel'
                      ? "2+ imágenes · se guardan juntas en Drive"
                      : "JPG, PNG, WEBP, GIF, MP4, MOV, WEBM · originales en Drive"}
                </p>
              </div>
              <button
                onClick={() => fileInputRef.current?.click()}
                className="px-3 py-1 text-xs rounded bg-sys-accent text-sys-on font-medium hover:opacity-90"
              >
                Seleccionar
              </button>
            </div>
          )}

          <div className="flex justify-end">
            <button
              onClick={() => {
                setIsAdding(false)
                setUploadMode('single')
                setCarouselName("")
                setReelInputMode("file")
                setReelExternalUrl("")
              }}
              className="text-[11px] text-sys-dim hover:text-sys-strong"
            >
              Cerrar
            </button>
          </div>
        </div>
      )}

      {uploadQueue.length > 0 && (
        <div className="space-y-2">
          {uploadQueue.map((u) => (
            <div key={u.id} className="bg-sys-column border border-sys-line rounded-lg p-2">
              <div className="flex items-center justify-between text-[11px] text-sys-soft mb-1">
                <span className="truncate">{u.fileName || u.id}</span>
                <span>{u.stage === "error" ? "Error" : `${u.percent}%`}</span>
              </div>
              <div className="h-1.5 w-full bg-sys-column rounded-full overflow-hidden">
                <div
                  className={cn(
                    "h-full transition-all",
                    u.stage === "error" ? "bg-sys-danger/70" : "bg-sys-accent"
                  )}
                  style={{ width: `${Math.min(100, Math.max(0, u.percent))}%` }}
                />
              </div>
              {u.message && (
                <div className="mt-1 flex items-start justify-between gap-3 text-[11px]">
                  <p className="text-sys-danger">{u.message}</p>
                  {u.stage === "error" && (
                    <span className="flex shrink-0 gap-2">
                      {failedUploads[u.id] && (
                        <button type="button" onClick={failedUploads[u.id]} className="text-sys-accent hover:underline">Reintentar</button>
                      )}
                      <button type="button" onClick={() => dropUploadRow(u.id)} className="text-sys-dim hover:text-sys-strong">Descartar</button>
                    </span>
                  )}
                </div>
              )}
            </div>
          ))}
        </div>
      )}

      {deliveryNotificationWarning && (
        <div className="rounded-lg border border-sys-warn/30 bg-sys-warn/10 px-3 py-2 text-[11px] text-sys-warn">
          <p>{deliveryNotificationWarning.message}</p>
          {deliveryNotificationWarning.details.length > 0 && (
            <div className="mt-2 space-y-1 border-t border-sys-warn/10 pt-2 text-[11px] text-sys-warn">
              {deliveryNotificationWarning.details.slice(0, 3).map((detail, index) => (
                <p key={`${detail}-${index}`}>{detail}</p>
              ))}
              {deliveryNotificationWarning.details.length > 3 && (
                <p>+{deliveryNotificationWarning.details.length - 3} detalle(s) más</p>
              )}
              <p className="text-sys-warn">
                Podés revisar estos accesos en Perfil del cliente y compartir un link directo si hace falta.
              </p>
            </div>
          )}
        </div>
      )}

      {/* Asset list */}
      {assets.length === 0 && !isAdding ? (
        <div className="rounded-lg border border-dashed border-sys-line bg-sys-column px-4 py-4 text-center">
          <p className="text-xs font-medium text-sys-dim">Todavía no hay archivos</p>
          <p className="mt-1 text-[11px] text-sys-dim">Agregá el primer archivo para comenzar la entrega o revisión.</p>
        </div>
      ) : (
        <div className="space-y-2">
          {(() => {
            // Group carousel items together
            const groups: { groupId: string | null; items: AssetWithVersions[] }[] = []
            const seen = new Set<string>()

            for (const asset of assets) {
              if (seen.has(asset.id)) continue

              if (asset.asset_type === 'carousel' && asset.group_id) {
                if (!seen.has(asset.group_id)) {
                  const groupItems = assets
                    .filter(a => a.group_id === asset.group_id)
                    .sort((a, b) => (a.group_order ?? 0) - (b.group_order ?? 0))
                  groupItems.forEach(a => seen.add(a.id))
                  seen.add(asset.group_id)
                  groups.push({ groupId: asset.group_id, items: groupItems })
                }
              } else {
                seen.add(asset.id)
                groups.push({ groupId: null, items: [asset] })
              }
            }

            return groups.map(({ groupId, items }) => {
              if (groupId) {
                const managedSlide = items.length === 1 ? items[0] : items.find((item) => item.id === managedSlideId)
                // Render carousel group
                const firstAsset = items[0]
                const isGroupExpanded = expandedAsset === groupId
                return (
                  <div key={groupId} className="bg-sys-column border border-sys-line rounded-lg overflow-hidden">
                    <div
                      className="flex items-center gap-2 px-3 py-2 cursor-pointer hover:bg-sys-line/60 transition-colors"
                      onClick={() => setExpandedAsset(isGroupExpanded ? null : groupId)}
                    >
                      {isGroupExpanded ? (
                        <ChevronDown className="h-3.5 w-3.5 text-sys-dim shrink-0" />
                      ) : (
                        <ChevronRight className="h-3.5 w-3.5 text-sys-dim shrink-0" />
                      )}

                      {/* Stacked thumbnails */}
                      <div className="relative w-10 h-8 shrink-0">
                        {items.slice(0, 3).map((item, idx) => {
                          const v = currentVersionOf(item)
                          return (
                            <div
                              key={item.id}
                              className="absolute rounded overflow-hidden bg-sys-column border border-sys-line"
                              style={{
                                width: 28, height: 28,
                                left: idx * 5,
                                top: 0,
                                zIndex: 3 - idx,
                              }}
                            >
                              {v?.thumbnail_url ? (
                                <img src={v.thumbnail_url} alt="" className="w-full h-full object-cover" />
                              ) : (
                                <div className="w-full h-full flex items-center justify-center">
                                  <ImageIcon className="h-3 w-3 text-sys-dim" />
                                </div>
                              )}
                            </div>
                          )
                        })}
                      </div>

                      <div className="flex-1 min-w-0">
                        <div className="flex items-center gap-1.5">
                          <Layers className="h-3 w-3 text-sys-soft shrink-0" />
                          <p className="text-xs text-sys-strong truncate">
                            {carouselBaseName(firstAsset.nombre) || "Carrusel"}
                          </p>
                        </div>
                        <p className="text-[11px] text-sys-dim">{items.length === 1 ? "1 imagen" : `${items.length} imágenes`}</p>
                      </div>

                      <span className="text-[11px] px-1.5 py-0.5 rounded-full font-medium shrink-0 bg-sys-line text-sys-soft">
                        Carrusel
                      </span>

                      {/* Carousel action buttons */}
                      <div className="flex items-center gap-1 shrink-0" onClick={(e) => e.stopPropagation()}>
                        <button
                          onClick={() => {
                            setEditingCarouselId(groupId)
                            setEditingCarouselName(carouselBaseName(firstAsset.nombre))
                          }}
                          className="p-1 hover:bg-sys-line/60 rounded transition-colors text-sys-dim hover:text-sys-strong"
                          title="Editar nombre"
                        >
                          <Pencil className="h-3 w-3" />
                        </button>
                        <button
                          onClick={() => {
                            setAddingSlidesToGroup(groupId)
                            setTimeout(() => carouselFileInputRef.current?.click(), 0)
                          }}
                          className="p-1 hover:bg-sys-line/60 rounded transition-colors text-sys-dim hover:text-sys-strong"
                          title="Agregar slides"
                        >
                          <PlusCircle className="h-3 w-3" />
                        </button>
                        <button
                          onClick={async () => {
                            const accepted = await confirm({ title: "¿Eliminar este carrusel?", description: `Se borran sus ${items.length} imágenes, con versiones y comentarios.`, confirmText: "Eliminar", tone: "danger" })
                            if (!accepted) return
                            report("No se pudo eliminar el carrusel", await deleteCarouselGroup(groupId).catch(() => ({ success: false, error: undefined })))
                            await refresh()
                          }}
                          className="p-1 hover:bg-sys-danger/10 rounded transition-colors text-sys-dim hover:text-sys-danger"
                          title="Eliminar carrusel"
                        >
                          <Trash2 className="h-3 w-3" />
                        </button>
                      </div>
                    </div>

                    {/* Inline edit name form */}
                    {editingCarouselId === groupId && (
                      <div className="px-3 py-2 border-t border-sys-line flex items-center gap-2">
                        <input
                          type="text"
                          value={editingCarouselName}
                          onChange={(e) => setEditingCarouselName(e.target.value)}
                          className="flex-1 text-xs bg-sys-column border border-sys-line rounded px-2 py-1.5 text-sys-strong placeholder:text-sys-dim outline-none focus:border-sys-accent"
                          placeholder="Nombre del carrusel"
                          autoFocus
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') void handleRenameCarousel(groupId)
                            if (e.key === 'Escape') {
                              e.preventDefault()
                              setEditingCarouselId(null)
                            }
                          }}
                        />
                        <button
                          onClick={async () => {
                            if (editingCarouselName.trim()) {
                              await renameCarouselAssets(groupId, editingCarouselName.trim())
                              setEditingCarouselId(null)
                              await refresh()
                            }
                          }}
                          className="p-1.5 bg-sys-accent/20 hover:bg-sys-accent/30 rounded text-sys-accent"
                        >
                          <Check className="h-3 w-3" />
                        </button>
                        <button
                          onClick={() => setEditingCarouselId(null)}
                          className="p-1.5 bg-sys-column hover:bg-sys-line/60 rounded text-sys-dim"
                        >
                          <X className="h-3 w-3" />
                        </button>
                      </div>
                    )}

                    {isGroupExpanded && (
                      <div className="border-t border-sys-line px-3 py-3">
                        <p className="text-[11px] text-sys-dim mb-2 flex items-center gap-1">
                          <GripVertical className="h-3 w-3" /> Arrastrá para reordenar
                        </p>
                        {/* Horizontal carousel preview */}
                        <div className="flex gap-2 overflow-x-auto pb-2 -mx-1 px-1 scrollbar-thin">
                          {items.map((item, idx) => {
                            const v = currentVersionOf(item)
                            const thumbSrc = v?.thumbnail_url || v?.file_url
                            const isDragging = draggedItemId === item.id
                            const isDragTarget = dragOverItemId === item.id
                            return (
                              <div
                                key={item.id}
                                draggable
                                onDragStart={() => setDraggedItemId(item.id)}
                                onDragEnd={() => {
                                  const target = items.findIndex((candidate) => candidate.id === dragOverItemId)
                                  if (draggedItemId && target !== -1) void handleReorder(groupId, items, draggedItemId, target)
                                  setDraggedItemId(null)
                                  setDragOverItemId(null)
                                }}
                                onDragOver={(e) => {
                                  e.preventDefault()
                                  if (draggedItemId !== item.id) {
                                    setDragOverItemId(item.id)
                                  }
                                }}
                                onDragLeave={() => {
                                  if (dragOverItemId === item.id) setDragOverItemId(null)
                                }}
                                className={cn(
                                  "shrink-0 w-20 group cursor-grab active:cursor-grabbing transition-all",
                                  isDragging && "opacity-50 scale-95",
                                  isDragTarget && "border-l-2 border-sys-accent"
                                )}
                                onClick={() => handleOpenAssetDetail(item)}
                              >
                                <div className={cn(
                                  "w-20 h-20 rounded-lg overflow-hidden bg-sys-column border border-sys-line group-hover:border-sys-accent/40 transition-colors relative",
                                  isDragTarget && "ring-2 ring-sys-accent"
                                )}>
                                  {thumbSrc ? (
                                    <img src={thumbSrc} alt="" className="w-full h-full object-cover" />
                                  ) : (
                                    <div className="w-full h-full flex items-center justify-center">
                                      <ImageIcon className="h-5 w-5 text-sys-dim" />
                                    </div>
                                  )}
                                  <span className="absolute bottom-1 left-1 text-[9px] bg-black/70 text-[#fff] px-1 rounded">
                                    {idx + 1}
                                  </span>
                                  <div className="absolute top-1 right-1 opacity-0 group-hover:opacity-100 transition-opacity">
                                    <GripVertical className="h-3 w-3 text-sys-soft" />
                                  </div>
                                </div>
                                <div className="mt-1">
                                  <button
                                    type="button"
                                    onClick={(e) => {
                                      e.stopPropagation()
                                      setManagedSlideId(managedSlideId === item.id ? null : item.id)
                                    }}
                                    aria-expanded={managedSlide?.id === item.id}
                                    title="Cambiar estado, versión o acceso"
                                    className="text-[11px] px-1 py-0.5 rounded font-medium"
                                    style={{ color: STATUS_TONE[item.approval_status] }}
                                  >
                                    {item.is_reference ? "Referencia" : APPROVAL_STATUS_LABELS[item.approval_status]}
                                  </button>
                                </div>
                              </div>
                            )
                          })}
                        </div>
                        {managedSlide ? (
                          <div className="mt-2 space-y-3 border-t border-sys-line pt-3">
                            <div className="flex items-center justify-between gap-2 text-[11px] text-sys-soft">
                              <span className="truncate">{managedSlide.nombre}</span>
                              {items.length > 1 && (
                                <span className="flex shrink-0 gap-1">
                                  {([["Mover antes", -1], ["Mover después", 1]] as const).map(([label, step]) => {
                                    const target = items.indexOf(managedSlide) + step
                                    return (
                                      <button
                                        key={label}
                                        type="button"
                                        disabled={target < 0 || target >= items.length}
                                        onClick={() => void handleReorder(groupId, items, managedSlide.id, target)}
                                        className="rounded border border-sys-line px-2 py-1 text-[11px] hover:bg-sys-line/60 disabled:opacity-30"
                                      >
                                        {label}
                                      </button>
                                    )
                                  })}
                                </span>
                              )}
                            </div>
                            {renderAssetControls(managedSlide)}
                          </div>
                        ) : (
                          <p className="text-[11px] text-sys-dim">Tocá el estado de una imagen para cambiarlo o subir otra versión.</p>
                        )}
                      </div>
                    )}
                  </div>
                )
              }

              // Regular single asset or reel
              const asset = items[0]
              const isExpanded = expandedAsset === asset.id
              const latestVersion = currentVersionOf(asset)
              const isReel = asset.asset_type === 'reel'

              return (
                <div key={asset.id} className={cn(
                  "bg-sys-column border border-sys-line rounded-lg overflow-hidden",
                )}>
                  {/* Asset header */}
                  <div
                    className="flex items-center gap-2 px-3 py-2 cursor-pointer hover:bg-sys-line/60 transition-colors"
                    onClick={() => setExpandedAsset(isExpanded ? null : asset.id)}
                  >
                    {isExpanded ? (
                      <ChevronDown className="h-3.5 w-3.5 text-sys-dim shrink-0" />
                    ) : (
                      <ChevronRight className="h-3.5 w-3.5 text-sys-dim shrink-0" />
                    )}

                    {/* Thumbnail */}
                    {latestVersion?.thumbnail_url || (latestVersion && isImageUrl(latestVersion.file_url)) ? (
                      <div className="w-8 h-8 rounded overflow-hidden shrink-0 bg-sys-column relative">
                        <img
                          src={latestVersion?.thumbnail_url || latestVersion?.file_url || ""}
                          alt=""
                          className="w-full h-full object-cover"
                        />
                        {isReel && (
                          <div className="absolute inset-0 flex items-center justify-center bg-black/30">
                            <Film className="h-3 w-3 text-[#fff]" />
                          </div>
                        )}
                      </div>
                    ) : (
                      <div className="w-8 h-8 rounded bg-sys-column flex items-center justify-center shrink-0">
                        {isReel ? <Film className="h-4 w-4 text-sys-soft" /> : <ImageIcon className="h-4 w-4 text-sys-dim" />}
                      </div>
                    )}

                    <div className="flex-1 min-w-0">
                      <p className="text-xs text-sys-strong truncate">{asset.nombre}</p>
                      <p className="text-[11px] text-sys-dim">v{asset.current_version}</p>
                    </div>

                    {isReel && (
                      <span className="text-[11px] px-1.5 py-0.5 rounded-full font-medium shrink-0 bg-sys-line text-sys-soft">
                        Reel
                      </span>
                    )}

                    {/* Status badge */}
                    <span
                      className="text-[11px] px-1.5 py-0.5 rounded-full font-medium shrink-0"
                      style={{ color: STATUS_TONE[asset.approval_status] }}
                    >
                      {APPROVAL_STATUS_LABELS[asset.approval_status]}
                    </span>

                    {asset.is_reference && (
                      <span className="shrink-0 rounded-full bg-sys-line px-1.5 py-0.5 text-[11px] font-medium text-sys-dim">Referencia</span>
                    )}
                    {asset.access_revoked && (
                      <span className="text-[11px] px-1.5 py-0.5 rounded-full font-medium shrink-0 bg-sys-danger/10 text-sys-danger">
                        Acceso revocado
                      </span>
                    )}

                    {asset.iteration_count > 0 && (
                      <span className="text-[11px] text-sys-danger shrink-0">
                        ×{asset.iteration_count}
                      </span>
                    )}
                  </div>

                  {/* Expanded content */}
                  {isExpanded && (
                    <div className="border-t border-sys-line px-3 py-3 space-y-3">
                      {renderAssetControls(asset)}
                    </div>
                  )}
                </div>
              )
            })
          })()}
        </div>
      )}

      {/* Detail Modal */}
      {selectedAssetForDetail && (
        <AssetDetailModal
          asset={selectedAssetForDetail}
          initialVersionId={selectedVersionForDetail}
          isOpen={true}
          onClose={() => {
            setDetailAssetId(null)
            setSelectedVersionForDetail(undefined)
          }}
        />
      )}

      <CreativeAIStudioModal
        taskId={taskId}
        isOpen={showCreativeStudio}
        initialAssetId={creativeStudioAssetId}
        onClose={() => {
          setShowCreativeStudio(false)
          setCreativeStudioAssetId(null)
        }}
      />
    </div>
  )
}

function isImageUrl(url: string): boolean {
  return /\.(jpg|jpeg|png|gif|webp|svg|avif)(\?.*)?$/i.test(url)
}
