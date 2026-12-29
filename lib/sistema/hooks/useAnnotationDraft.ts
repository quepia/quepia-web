'use client';

import { useCallback, useReducer } from 'react';
import type { FeedbackType } from '@/types/sistema';

/** Coordenadas en -1: comentario general, sin punto en la imagen. */
export interface AnnotationDraft {
  x: number;
  y: number;
  type: FeedbackType;
  content: string;
}

const drafts = new Map<string, AnnotationDraft>();

/** Un borrador por versión: cambiar de pieza o cerrar el visor no lo mezcla ni lo pierde. */
export function useAnnotationDraft(versionId: string) {
  const [, rerender] = useReducer((count: number) => count + 1, 0);

  const setDraft = useCallback((next: AnnotationDraft | null, targetVersionId = versionId) => {
    if (next) drafts.set(targetVersionId, next);
    else drafts.delete(targetVersionId);
    rerender();
  }, [versionId]);

  /** Marcar otro punto mueve la nota; lo escrito queda. */
  const placeDraft = useCallback((x: number, y: number) => {
    const current = drafts.get(versionId);
    setDraft({ type: 'correction_minor', content: '', ...current, x, y });
  }, [setDraft, versionId]);

  return { draft: drafts.get(versionId) ?? null, setDraft, placeDraft };
}

/** Las flechas mueven el cursor mientras se escribe, no cambian de archivo. */
export function isTypingTarget(target: EventTarget | null) {
  return target instanceof HTMLElement
    && (target.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT', 'VIDEO'].includes(target.tagName));
}
