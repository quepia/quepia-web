'use client';

import { useState, useEffect, useCallback, useRef } from 'react';
import { createClient } from '@/lib/sistema/supabase/client';
import { reorderCarouselAssets, serverGetAssetsForTask, setAssetReference, toggleAssetAccess } from '@/lib/sistema/actions/assets';
import { publishTaskPatch } from '@/lib/sistema/task-sync';
import type {
  Asset,
  AssetVersion,
  AssetWithVersions,
  ApprovalStatus,
  Task,
} from '@/types/sistema';

type ActionResult = { success: boolean; error?: string };

const errorMessage = (error: unknown) =>
  error && typeof error === 'object' && 'message' in error ? String(error.message) : 'Probá de nuevo en un momento.';

const CHANGED_ELSEWHERE = 'No se guardó: alguien cambió este archivo o no tenés permiso. Ya actualizamos la lista.';

export function currentVersionOf(asset: AssetWithVersions): AssetVersion | undefined {
  return asset.versions?.find((version) => version.version_number === asset.current_version) || asset.versions?.[0];
}

/** Lo que el tablero necesita para dibujar la tarjeta, sin volver a pedir todo. */
function toBoardAssets(assets: AssetWithVersions[]) {
  return assets.map((asset) => {
    const version = currentVersionOf(asset);
    return {
      id: asset.id,
      approval_status: asset.approval_status,
      asset_type: asset.asset_type,
      group_id: asset.group_id,
      group_order: asset.group_order,
      thumbnail_url: version?.thumbnail_url || version?.preview_url || version?.file_url || null,
    };
  }) as Task['assets'];
}

export function useAssets(taskId?: string) {
  const [assets, setAssets] = useState<AssetWithVersions[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const requestRef = useRef(0);

  const load = useCallback(async (publish: boolean) => {
    if (!taskId) { setLoading(false); return; }
    const request = ++requestRef.current;
    const res = await serverGetAssetsForTask(taskId).catch(() => ({ success: false as const, data: undefined, error: undefined }));
    // Solo cuenta la última lectura: una anterior que llega tarde no pisa los cambios.
    if (request !== requestRef.current) return;
    if (res.success) {
      setAssets(res.data || []);
      setError(null);
      if (publish) publishTaskPatch(taskId, { assets: toBoardAssets(res.data || []) });
    } else {
      setError(res.error || 'No se pudieron cargar los archivos.');
    }
    setLoading(false);
  }, [taskId]);

  useEffect(() => { void load(false); }, [load]);

  const refresh = useCallback(() => load(true), [load]);

  /** Se ve al instante; si la base no lo guardó, vuelve atrás y devuelve el motivo. */
  const mutate = async (patches: Map<string, Partial<Asset>>, save: () => Promise<ActionResult>): Promise<ActionResult> => {
    const before = new Map(assets.map((asset) => [asset.id, asset]));
    requestRef.current += 1;
    setAssets((prev) => prev.map((asset) => patches.has(asset.id) ? { ...asset, ...patches.get(asset.id) } : asset));

    const result = await save().catch((err) => ({ success: false, error: errorMessage(err) }));
    if (!result.success) {
      setAssets((prev) => prev.map((asset) => {
        const patch = patches.get(asset.id);
        const original = before.get(asset.id);
        if (!patch || !original) return asset;
        return { ...asset, ...Object.fromEntries(Object.keys(patch).map((key) => [key, original[key as keyof Asset]])) };
      }));
    }
    await refresh();
    return result;
  };

  const updateApprovalStatus = (assetId: string, status: ApprovalStatus) => {
    const asset = assets.find((item) => item.id === assetId);
    if (!asset) return Promise.resolve<ActionResult>({ success: false, error: CHANGED_ELSEWHERE });

    return mutate(new Map([[assetId, { approval_status: status }]]), async () => {
      const supabase = createClient();
      const version = currentVersionOf(asset);
      if (status === 'approved_final' && version) {
        const { count, error: readError } = await supabase
          .from('sistema_annotations')
          .select('id', { count: 'exact', head: true })
          .eq('asset_version_id', version.id)
          .eq('resolved', false)
          .in('feedback_type', ['correction_critical', 'correction_minor']);
        if (readError) throw readError;
        if (count) return { success: false, error: `Quedan ${count} correcciones sin resolver en esta versión.` };
      }

      const { data, error: updateError } = await supabase
        .from('sistema_assets')
        .update({ approval_status: status })
        .eq('id', assetId)
        .eq('approval_status', asset.approval_status)
        .select('id')
        .maybeSingle();
      if (updateError) throw updateError;
      return data ? { success: true } : { success: false, error: CHANGED_ELSEWHERE };
    });
  };

  const setAccessRevoked = (assetId: string, revoked: boolean) =>
    mutate(new Map([[assetId, { access_revoked: revoked }]]), () => toggleAssetAccess(assetId, revoked));

  const setReference = (assetId: string, isReference: boolean) =>
    mutate(new Map([[assetId, { is_reference: isReference }]]), () => setAssetReference(assetId, isReference));

  const reorderCarousel = (groupId: string, assetIds: string[]) =>
    mutate(new Map(assetIds.map((id, index) => [id, { group_order: index }])), () => reorderCarouselAssets(groupId, assetIds));

  const deleteAsset = async (id: string): Promise<ActionResult> => {
    const { data, error: deleteError } = await createClient().from('sistema_assets').delete().eq('id', id).select('id').maybeSingle();
    await refresh();
    if (deleteError) return { success: false, error: errorMessage(deleteError) };
    return data ? { success: true } : { success: false, error: CHANGED_ELSEWHERE };
  };

  return {
    assets,
    loading,
    error,
    refresh,
    updateApprovalStatus,
    setAccessRevoked,
    setReference,
    reorderCarousel,
    deleteAsset,
  };
}
