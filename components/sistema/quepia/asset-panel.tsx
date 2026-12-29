"use client"

import { useEffect, useState, useRef, type ReactNode } from "react"
import { ChevronDown, ExternalLink, Folder, Image as ImageIcon, MoreHorizontal, Plus, X } from "lucide-react"
import { cn } from "@/lib/sistema/utils"
import { currentVersionOf, useAssets } from "@/lib/sistema/hooks/useAssets"
import type { AssetWithVersions, ApprovalStatus } from "@/types/sistema"
import { APPROVAL_STATUS_LABELS } from "@/types/sistema"
import { Button, Field, IconButton, INPUT, Loading, Segmented, Status, SURFACE } from "@/components/sistema/ui"
import { AssetDetailModal, STATUS_TONES } from "./asset-detail-modal"
import { BoardPopover, PanelDivider, PanelItem } from "./board-popover"
import { uploadAssetFile, planCarousel, uploadReelFile, uploadReelFileToDrive, createReelFromLink, createDriveFolderFromLink, type UploadProgressUpdate } from "@/lib/sistema/asset-upload"
import { renameCarouselAssets, deleteCarouselGroup, getNextGroupOrder } from "@/lib/sistema/actions/assets"
import { notifyClientAssetDeliveryBatch, sendTaskAssetsToTelegram } from "@/lib/sistema/actions/notifications"
import { useToast } from "@/components/ui/toast-provider"
import { useConfirm } from "@/components/ui/confirm-provider"
import { ClientNotificationScheduler } from "./client-notification-scheduler"
import { CreativeAIStudioModal } from "./creative-ai-studio-modal"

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

  if (loading) return <Loading label="Cargando archivos" className="py-4" />

  if (loadError && assets.length === 0) {
    return (
      <div className="flex flex-wrap items-center justify-between gap-2 text-[13px] text-sys-dim">
        <span>No se pudieron cargar los archivos: {loadError}</span>
        <Button onClick={() => void refresh()}>Reintentar</Button>
      </div>
    )
  }

  const openStudio = (assetId: string | null) => {
    setCreativeStudioAssetId(assetId)
    setShowCreativeStudio(true)
  }

  /** Acciones, estado y versiones de un archivo suelto o de una pieza de carrusel. */
  const renderAssetControls = (asset: AssetWithVersions): ReactNode => {
    const nextStatuses = statusTransitions[asset.approval_status]
    return (
      <div className="space-y-4">
        <div className="flex flex-wrap items-center gap-2">
          <Button onClick={() => handleOpenAssetDetail(asset)}>Ver y anotar</Button>
          {uploadingVersion !== asset.id && <Button onClick={() => setUploadingVersion(asset.id)}>Subir v{asset.current_version + 1}</Button>}
          <Button variant="ghost" onClick={() => openStudio(asset.id)}>Revisar con IA</Button>
          <BoardPopover label={`Más acciones de ${asset.nombre}`} trigger={<MoreHorizontal className="h-4 w-4" />}>
            {(close) => (
              <>
                <PanelItem
                  title={asset.is_reference ? "Pasa a ser una entrega que el cliente puede ver" : "El cliente deja de verlo y no se incluye en los avisos"}
                  onClick={async () => { close(); report("No se guardó el cambio", await setReference(asset.id, !asset.is_reference)) }}
                >
                  {asset.is_reference ? "Convertir en entrega" : "Marcar como referencia interna"}
                </PanelItem>
                <PanelItem onClick={async () => { close(); report("No se cambió el acceso", await setAccessRevoked(asset.id, !asset.access_revoked)) }}>
                  {asset.access_revoked ? "Devolver el acceso al cliente" : "Quitar el acceso al cliente"}
                </PanelItem>
                <PanelDivider />
                <PanelItem
                  danger
                  onClick={async () => {
                    close()
                    const accepted = await confirm({ title: `¿Eliminar «${asset.nombre}»?`, description: "Se borran también sus versiones y comentarios.", confirmText: "Eliminar", tone: "danger" })
                    if (accepted) report("No se pudo eliminar", await deleteAsset(asset.id))
                  }}
                >
                  Eliminar
                </PanelItem>
              </>
            )}
          </BoardPopover>
        </div>

        {uploadingVersion === asset.id && (
          <div className="space-y-2">
            <input
              ref={versionFileRef}
              type="file"
              aria-label="Archivo de la nueva versión"
              accept="image/jpeg,image/png,image/webp,image/gif,video/mp4,video/quicktime,video/webm"
              className={cn(INPUT, "file:mr-3 file:border-0 file:bg-transparent file:p-0 file:text-[13px] file:text-sys-soft")}
            />
            <input
              type="text"
              aria-label="Notas de la versión"
              value={versionNotes}
              onChange={(e) => setVersionNotes(e.target.value)}
              placeholder="Qué cambió (opcional)"
              className={INPUT}
              onKeyDown={(e) => { if (e.key === "Enter") handleAddVersion(asset.id, asset.current_version) }}
            />
            <div className="flex gap-2">
              <Button onClick={() => handleAddVersion(asset.id, asset.current_version)}>Subir v{asset.current_version + 1}</Button>
              <Button variant="ghost" onClick={() => setUploadingVersion(null)}>Cancelar</Button>
            </div>
          </div>
        )}

        {nextStatuses.length > 0 && (
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-[12px] text-sys-dim">Pasar a</span>
            {nextStatuses.map((status) => (
              <Button
                key={status}
                className="h-7 px-2.5 text-[12px]"
                onClick={async () => { report("No se cambió el estado", await updateApprovalStatus(asset.id, status)) }}
              >
                {APPROVAL_STATUS_LABELS[status]}
              </Button>
            ))}
          </div>
        )}

        <div>
          <h4 className="mb-1 text-[12px] text-sys-dim">Versiones</h4>
          <ul>
            {(asset.versions || []).map((v) => (
              <li key={v.id} className="flex items-center gap-2 text-[13px]">
                <button type="button" onClick={() => handleOpenAssetDetail(asset, v.id)} title="Ver y anotar" className="flex min-h-10 min-w-0 flex-1 items-center gap-2.5 text-left text-sys-soft hover:text-sys-strong">
                  <span className="w-6 shrink-0 tabular-nums text-sys-dim">v{v.version_number}</span>
                  {(v.thumbnail_url || isImageUrl(v.file_url)) && (
                    <img src={v.thumbnail_url || v.file_url} alt="" className="h-8 w-8 shrink-0 rounded bg-sys-line object-cover" />
                  )}
                  <span className="min-w-0 truncate">{v.notes || v.original_filename || v.file_url.split('/').pop()}</span>
                </button>
                {v.drive_month_folder_link && (
                  <a href={v.drive_month_folder_link} target="_blank" rel="noopener noreferrer" aria-label={`Abrir la copia de v${v.version_number} en Drive`} title="Abrir la copia mensual en Drive" className={ICON_LINK}>
                    <Folder className="h-3.5 w-3.5" />
                  </a>
                )}
                <a href={v.file_url} target="_blank" rel="noopener noreferrer" aria-label={`Abrir el archivo de v${v.version_number}`} title="Abrir archivo" className={ICON_LINK}>
                  <ExternalLink className="h-3.5 w-3.5" />
                </a>
              </li>
            ))}
          </ul>
        </div>
      </div>
    )
  }

  const closeUploadForm = () => {
    setIsAdding(false)
    setUploadMode('single')
    setCarouselName("")
    setReelInputMode("file")
    setReelExternalUrl("")
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
        <h3 className="flex items-baseline gap-2 text-[13px] font-semibold text-sys-strong">
          Archivos <span className="font-normal tabular-nums text-sys-dim">{assets.length}</span>
        </h3>
        <div className="flex flex-wrap items-center gap-1">
          <Button variant="ghost" className="px-2.5" onClick={() => openStudio(null)}>Estudio con IA</Button>
          <Button
            variant="ghost"
            className="px-2.5"
            onClick={handleNotifyClient}
            loading={isSendingDeliveryNotification}
            disabled={notifiableAssetCount === 0}
            title={notifiableAssetCount === 0 ? "Disponible cuando haya entregas nuevas" : "Avisar al cliente que hay entregas nuevas"}
          >
            {isSendingDeliveryNotification ? "Notificando…" : "Notificar al cliente"}
            {notifiableAssetCount > 0 && !isSendingDeliveryNotification && <span className="tabular-nums text-sys-dim">{notifiableAssetCount}</span>}
          </Button>
          <Button
            variant="ghost"
            className="px-2.5"
            onClick={handleSendAssetsToTelegram}
            loading={isSendingTelegramAssets}
            disabled={telegramEligibleAssetCount === 0}
            title={telegramEligibleAssetCount === 0 ? "Disponible cuando haya entregas" : "Enviar las entregas a Telegram"}
          >
            {isSendingTelegramAssets ? "Enviando…" : "Enviar a Telegram"}
          </Button>
          <Button
            className="ml-1"
            onClick={() => {
              setIsAdding(true)
              fileInputRef.current?.click()
            }}
          >
            <Plus className="h-3.5 w-3.5" /> Agregar
          </Button>
        </div>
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

      {isAdding && (
        <div
          className={cn("space-y-3 rounded-lg border border-dashed p-4 transition-colors", isDragOver && !isLinkMode ? "border-sys-accent bg-sys-accent/5" : "border-sys-line")}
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

          <div className="flex items-start justify-between gap-2">
            <div className="flex min-w-0 flex-wrap gap-2">
              <Segmented
                label="Qué vas a agregar"
                items={[
                  { id: 'single', label: 'Archivos' },
                  { id: 'carousel', label: 'Carrusel' },
                  { id: 'reel', label: 'Reel' },
                  { id: 'folder', label: 'Carpeta' },
                ]}
                value={uploadMode}
                onChange={(mode) => {
                  setUploadMode(mode)
                  if (mode === 'reel') {
                    setReelInputMode("drive")
                  } else if (mode === 'folder') {
                    setReelInputMode("file")
                  } else {
                    setReelInputMode("file")
                    setReelExternalUrl("")
                  }
                }}
              />
              {uploadMode === "reel" && (
                <Segmented
                  label="Dónde guardar el reel"
                  items={[
                    { id: "drive", label: "Drive" },
                    { id: "file", label: "Sistema" },
                    { id: "link", label: "Enlace" },
                  ]}
                  value={reelInputMode}
                  onChange={setReelInputMode}
                />
              )}
            </div>
            <IconButton label="Cerrar" className="-mr-2 -mt-0.5" onClick={closeUploadForm}><X className="h-4 w-4" /></IconButton>
          </div>

          {uploadMode !== 'single' && (
            <Field label={uploadMode === 'carousel' ? "Nombre del carrusel" : uploadMode === 'folder' ? "Nombre de la carpeta" : "Nombre del reel"}>
              <input type="text" value={carouselName} onChange={(e) => setCarouselName(e.target.value)} placeholder="Opcional" className={INPUT} />
            </Field>
          )}

          {isLinkMode ? (
            <div className="flex flex-wrap items-end gap-2">
              <Field label={isFolderLinkMode ? "Enlace de la carpeta de Drive" : "Enlace de Drive u otra web"} className="min-w-0 flex-1 basis-60">
                <input
                  type="url"
                  value={reelExternalUrl}
                  onChange={(e) => setReelExternalUrl(e.target.value)}
                  placeholder={isFolderLinkMode ? "https://drive.google.com/drive/folders/…" : "https://drive.google.com/file/d/…/view"}
                  className={INPUT}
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
              </Field>
              <Button variant="primary" onClick={isFolderLinkMode ? handleCreateFolderFromLink : handleCreateReelFromLink} disabled={!reelExternalUrl.trim()}>
                {isFolderLinkMode ? "Agregar carpeta" : "Agregar reel"}
              </Button>
            </div>
          ) : (
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="min-w-0 flex-1 basis-60">
                <p className="text-[13px] text-sys-strong">
                  {uploadMode === 'carousel' ? "Arrastrá las imágenes del carrusel" : uploadMode === 'reel' ? "Arrastrá el video del reel" : "Arrastrá los archivos acá"}
                </p>
                <p className="mt-0.5 text-[12px] text-sys-dim">
                  {uploadMode === 'reel'
                    ? reelInputMode === "drive"
                      ? "MP4, MOV o WEBM. Se guarda en Drive."
                      : "MP4, MOV o WEBM, hasta 100 MB."
                    : uploadMode === 'carousel'
                      ? "Dos imágenes o más. Se guardan juntas en Drive."
                      : "JPG, PNG, WEBP, GIF, MP4, MOV o WEBM. Los originales van a Drive."}
                </p>
              </div>
              <Button variant="primary" onClick={() => fileInputRef.current?.click()}>Elegir {uploadMode === 'reel' ? "video" : uploadMode === 'carousel' ? "imágenes" : "archivos"}</Button>
            </div>
          )}
        </div>
      )}

      {uploadQueue.length > 0 && (
        <ul className="space-y-3">
          {uploadQueue.map((u) => (
            <li key={u.id} className="text-[12px]">
              <div className="flex items-center justify-between gap-3 text-sys-soft">
                <span className="truncate">{u.fileName || u.id}</span>
                <span className={cn("shrink-0 tabular-nums", u.stage === "error" ? "text-sys-danger" : "text-sys-dim")}>{u.stage === "error" ? "No se subió" : `${u.percent}%`}</span>
              </div>
              {u.stage !== "error" && (
                <div className="mt-1.5 h-1 w-full overflow-hidden rounded-full bg-sys-line">
                  <div className="h-full bg-sys-accent transition-[width]" style={{ width: `${Math.min(100, Math.max(0, u.percent))}%` }} />
                </div>
              )}
              {(u.message || u.stage === "error") && (
                <div className="mt-1 flex flex-wrap items-center justify-between gap-x-3">
                  <p className={u.stage === "error" ? "text-sys-danger" : "text-sys-dim"}>{u.message}</p>
                  {u.stage === "error" && (
                    <span className="flex shrink-0 gap-1">
                      {failedUploads[u.id] && <Button className="h-7 px-2 text-[12px]" onClick={failedUploads[u.id]}>Reintentar</Button>}
                      <Button variant="ghost" className="h-7 px-2 text-[12px]" onClick={() => dropUploadRow(u.id)}>Descartar</Button>
                    </span>
                  )}
                </div>
              )}
            </li>
          ))}
        </ul>
      )}

      {deliveryNotificationWarning && (
        <div role="alert" className="text-[12px] leading-5 text-sys-dim">
          <p className="font-medium text-sys-warn">{deliveryNotificationWarning.message}</p>
          {deliveryNotificationWarning.details.length > 0 && (
            <>
              {deliveryNotificationWarning.details.slice(0, 3).map((detail, index) => (
                <p key={`${detail}-${index}`}>{detail}</p>
              ))}
              {deliveryNotificationWarning.details.length > 3 && <p>Y {deliveryNotificationWarning.details.length - 3} más.</p>}
              <p>Podés revisar los accesos en el perfil del cliente y compartir un enlace directo.</p>
            </>
          )}
        </div>
      )}

      {assets.length === 0 && !isAdding ? (
        <p className="text-[13px] text-sys-dim">Todavía no hay archivos. Agregá el primero para empezar la revisión.</p>
      ) : assets.length > 0 && (
        <ul className={cn(SURFACE, "divide-y divide-sys-line")}>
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
              const asset = items[0]
              const rowId = groupId || asset.id
              const isExpanded = expandedAsset === rowId
              const toggle = () => setExpandedAsset(isExpanded ? null : rowId)

              if (groupId) {
                const managedSlide = items.length === 1 ? items[0] : items.find((item) => item.id === managedSlideId)
                const name = carouselBaseName(asset.nombre) || "Carrusel"
                // El estado más atrasado manda; si no son todas iguales, cuántas quedaron ahí.
                const status = STATUS_ORDER.find((candidate) => items.some((item) => item.approval_status === candidate))
                const inStatus = items.filter((item) => item.approval_status === status).length
                return (
                  <li key={groupId}>
                    <div className="flex items-center pr-1">
                      <RowToggle
                        expanded={isExpanded}
                        onClick={toggle}
                        thumb={thumbOf(asset)}
                        name={name}
                        meta={`Carrusel, ${items.length === 1 ? "1 imagen" : `${items.length} imágenes`}`}
                        status={status}
                        statusCount={inStatus < items.length ? inStatus : undefined}
                      />
                      <BoardPopover label={`Más acciones de ${name}`} align="right" trigger={<MoreHorizontal className="h-4 w-4" />}>
                        {(close) => (
                          <>
                            <PanelItem onClick={() => { close(); setEditingCarouselId(groupId); setEditingCarouselName(carouselBaseName(asset.nombre)) }}>Cambiar el nombre</PanelItem>
                            <PanelItem onClick={() => { close(); setAddingSlidesToGroup(groupId); setTimeout(() => carouselFileInputRef.current?.click(), 0) }}>Agregar imágenes</PanelItem>
                            <PanelDivider />
                            <PanelItem
                              danger
                              onClick={async () => {
                                close()
                                const accepted = await confirm({ title: "¿Eliminar este carrusel?", description: `Se borran sus ${items.length} imágenes, con versiones y comentarios.`, confirmText: "Eliminar", tone: "danger" })
                                if (!accepted) return
                                report("No se pudo eliminar el carrusel", await deleteCarouselGroup(groupId).catch(() => ({ success: false, error: undefined })))
                                await refresh()
                              }}
                            >
                              Eliminar el carrusel
                            </PanelItem>
                          </>
                        )}
                      </BoardPopover>
                    </div>

                    {editingCarouselId === groupId && (
                      <div className="flex items-center gap-2 px-3 pb-3">
                        <input
                          type="text"
                          aria-label="Nombre del carrusel"
                          value={editingCarouselName}
                          onChange={(e) => setEditingCarouselName(e.target.value)}
                          className={cn(INPUT, "min-w-0 flex-1")}
                          autoFocus
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') void handleRenameCarousel(groupId)
                            if (e.key === 'Escape') {
                              e.preventDefault()
                              setEditingCarouselId(null)
                            }
                          }}
                        />
                        <Button
                          onClick={async () => {
                            if (editingCarouselName.trim()) {
                              await renameCarouselAssets(groupId, editingCarouselName.trim())
                              setEditingCarouselId(null)
                              await refresh()
                            }
                          }}
                        >
                          Guardar
                        </Button>
                        <IconButton label="Cancelar" onClick={() => setEditingCarouselId(null)}><X className="h-4 w-4" /></IconButton>
                      </div>
                    )}

                    {isExpanded && (
                      <div className="px-3 pb-4">
                        <div className="-mx-1 flex gap-2 overflow-x-auto px-1 py-1">
                          {items.map((item, idx) => {
                            const thumbSrc = thumbOf(item) || currentVersionOf(item)?.file_url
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
                                className={cn("w-28 shrink-0 cursor-grab active:cursor-grabbing", isDragging && "opacity-50")}
                              >
                                <div
                                  role="button"
                                  tabIndex={0}
                                  aria-label={`Ver y anotar la imagen ${idx + 1}`}
                                  onClick={() => handleOpenAssetDetail(item)}
                                  onKeyDown={(e) => {
                                    if (e.key !== "Enter" && e.key !== " ") return
                                    e.preventDefault()
                                    handleOpenAssetDetail(item)
                                  }}
                                  className={cn("relative aspect-[4/5] overflow-hidden rounded-md bg-sys-line", isDragTarget && "ring-2 ring-sys-accent")}
                                >
                                  {thumbSrc
                                    ? <img src={thumbSrc} alt="" className="h-full w-full object-cover" />
                                    : <span className="flex h-full items-center justify-center text-[12px] text-sys-dim">Sin vista previa</span>}
                                  <span className="absolute bottom-1 left-1 rounded bg-black/70 px-1.5 text-[11px] tabular-nums text-[#fff]">{idx + 1}</span>
                                </div>
                                <button
                                  type="button"
                                  onClick={() => setManagedSlideId(managedSlideId === item.id ? null : item.id)}
                                  aria-expanded={managedSlide?.id === item.id}
                                  title="Cambiar estado, versión o acceso"
                                  className={cn("mt-1 flex min-h-8 w-full items-center justify-between gap-1 rounded px-1 text-left hover:bg-sys-hover", managedSlide?.id === item.id && "bg-sys-hover")}
                                >
                                  <Status tone={item.is_reference ? "dim" : STATUS_TONES[item.approval_status]} className="min-w-0 truncate">
                                    {item.is_reference ? "Referencia" : APPROVAL_STATUS_LABELS[item.approval_status]}
                                  </Status>
                                  <ChevronDown className="h-3 w-3 shrink-0 text-sys-dim" aria-hidden />
                                </button>
                              </div>
                            )
                          })}
                        </div>
                        {managedSlide ? (
                          <div className="mt-3 border-t border-sys-line pt-3">
                            {items.length > 1 && (
                              <div className="mb-3 flex flex-wrap items-center justify-between gap-2 text-[13px]">
                                <span className="font-medium text-sys-strong">Imagen {items.indexOf(managedSlide) + 1}</span>
                                <span className="flex gap-1">
                                  {([["Mover antes", -1], ["Mover después", 1]] as const).map(([label, step]) => {
                                    const target = items.indexOf(managedSlide) + step
                                    return (
                                      <Button key={label} variant="ghost" className="px-2 text-[12px]" disabled={target < 0 || target >= items.length} onClick={() => void handleReorder(groupId, items, managedSlide.id, target)}>
                                        {label}
                                      </Button>
                                    )
                                  })}
                                </span>
                              </div>
                            )}
                            {renderAssetControls(managedSlide)}
                          </div>
                        ) : (
                          <p className="mt-2 text-[12px] text-sys-dim">Arrastrá para reordenar. Tocá el estado de una imagen para cambiarlo o subir otra versión.</p>
                        )}
                      </div>
                    )}
                  </li>
                )
              }

              // Regular single asset or reel
              return (
                <li key={asset.id}>
                  <RowToggle
                    expanded={isExpanded}
                    onClick={toggle}
                    thumb={thumbOf(asset)}
                    name={asset.nombre}
                    meta={[
                      asset.asset_type === 'reel' ? "Reel" : asset.asset_type === 'folder' ? "Carpeta" : null,
                      `v${asset.current_version}`,
                      asset.is_reference && "referencia interna",
                      asset.iteration_count > 0 && (asset.iteration_count === 1 ? "1 ronda de cambios" : `${asset.iteration_count} rondas de cambios`),
                    ].filter(Boolean).join(", ")}
                    warning={asset.access_revoked ? "Sin acceso del cliente" : undefined}
                    status={asset.approval_status}
                  />
                  {isExpanded && <div className="px-3 pb-4 pt-1">{renderAssetControls(asset)}</div>}
                </li>
              )
            })
          })()}
        </ul>
      )}

      <ClientNotificationScheduler
        taskId={taskId}
        projectId={projectId}
        userId={userId}
        assets={assets}
      />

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

const ICON_LINK = "inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-md text-sys-dim transition-colors hover:bg-sys-line/60 hover:text-sys-strong [@media(pointer:coarse)]:h-10 [@media(pointer:coarse)]:w-10"

const STATUS_ORDER: ApprovalStatus[] = ["changes_requested", "pending_review", "approved_internal", "approved_final", "published"]

function RowToggle({ expanded, onClick, thumb, name, meta, warning, status, statusCount }: {
  expanded: boolean
  onClick: () => void
  thumb: string | null
  name: string
  meta: string
  warning?: string
  status?: ApprovalStatus
  /** Cuántas piezas del carrusel están en ese estado, si no son todas. */
  statusCount?: number
}) {
  const statusLabel = status && `${APPROVAL_STATUS_LABELS[status]}${statusCount ? ` (${statusCount})` : ""}`
  return (
    <button type="button" aria-expanded={expanded} onClick={onClick} className="flex min-w-0 flex-1 items-center gap-3 rounded-lg p-3 text-left transition-colors hover:bg-sys-hover w-full">
      {thumb
        ? <img src={thumb} alt="" className="h-14 w-11 shrink-0 rounded bg-sys-line object-cover" />
        : <span className="flex h-14 w-11 shrink-0 items-center justify-center rounded bg-sys-line text-sys-dim"><ImageIcon className="h-4 w-4" aria-hidden /></span>}
      <span className="min-w-0 flex-1">
        <span className="block truncate text-[13px] font-medium text-sys-strong">{name}</span>
        <span className="mt-0.5 block truncate text-[12px] tabular-nums text-sys-dim">{meta}</span>
        {warning && <Status tone="warn" className="block">{warning}</Status>}
        {status && <Status tone={STATUS_TONES[status]} className="block sm:hidden">{statusLabel}</Status>}
      </span>
      {status && <Status tone={STATUS_TONES[status]} className="shrink-0 max-sm:hidden">{statusLabel}</Status>}
      <ChevronDown className={cn("h-4 w-4 shrink-0 text-sys-dim transition-transform", expanded && "rotate-180")} aria-hidden />
    </button>
  )
}

function thumbOf(asset: AssetWithVersions): string | null {
  const version = currentVersionOf(asset)
  return version?.thumbnail_url || (version && isImageUrl(version.file_url) ? version.file_url : null)
}

function isImageUrl(url: string): boolean {
  return /\.(jpg|jpeg|png|gif|webp|svg|avif)(\?.*)?$/i.test(url)
}
