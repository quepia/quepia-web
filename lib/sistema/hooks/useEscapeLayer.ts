'use client';

import { useCallback, useEffect, useRef } from 'react';

const layers: { onEscape: () => void }[] = [];

function handleKeyDown(event: KeyboardEvent) {
  if (event.key !== 'Escape' || event.defaultPrevented || event.isComposing) return;
  const top = layers[layers.length - 1];
  if (!top) return;
  event.preventDefault();
  top.onEscape();
}

/**
 * Escape cierra solo la capa de arriba. Un campo que cancela su edición con
 * Escape llama a `preventDefault()` y ninguna capa se cierra.
 */
export function useEscapeLayer(active: boolean, onEscape: () => void) {
  const handlerRef = useRef(onEscape);
  const layerRef = useRef<{ onEscape: () => void } | null>(null);

  useEffect(() => { handlerRef.current = onEscape; });

  useEffect(() => {
    if (!active) return;
    const layer = { onEscape: () => handlerRef.current() };
    layerRef.current = layer;
    if (layers.length === 0) window.addEventListener('keydown', handleKeyDown);
    layers.push(layer);
    return () => {
      layers.splice(layers.indexOf(layer), 1);
      if (layerRef.current === layer) layerRef.current = null;
      if (layers.length === 0) window.removeEventListener('keydown', handleKeyDown);
    };
  }, [active]);

  /** Para atajos de teclado que no deben actuar detrás de otra ventana. */
  return useCallback(() => layerRef.current !== null && layers[layers.length - 1] === layerRef.current, []);
}
