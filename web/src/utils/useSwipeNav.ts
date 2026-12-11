import { useRef } from 'react';
import type { TouchEvent } from 'react';

export function detectSwipeDirection(
  dx: number,
  dy: number,
  thresholdPx = 56
): 'left' | 'right' | null {
  const absX = Math.abs(dx);
  const absY = Math.abs(dy);
  // Require horizontal dominance so normal vertical page scrolling never triggers a swipe
  if (absX < thresholdPx || absX < absY * 1.45) return null;
  return dx < 0 ? 'left' : 'right';
}

interface SwipeOptions {
  onSwipeLeft?: () => void;
  onSwipeRight?: () => void;
  disabled?: boolean;
}

/**
 * Lightweight zero-dependency touch swipe hook for flashcards & modals.
 * Automatically ignores swipes starting inside inputs, textareas, or horizontally scrollable strips.
 */
export function useSwipeNav({ onSwipeLeft, onSwipeRight, disabled = false }: SwipeOptions) {
  const startRef = useRef<{ x: number; y: number } | null>(null);

  const onTouchStart = (e: TouchEvent) => {
    if (disabled || e.touches.length !== 1) {
      startRef.current = null;
      return;
    }
    const target = e.target as HTMLElement | null;
    if (target && target.closest('input, textarea, select, [data-no-swipe="true"]')) {
      startRef.current = null;
      return;
    }
    const t = e.touches[0];
    startRef.current = { x: t.clientX, y: t.clientY };
  };

  const onTouchEnd = (e: TouchEvent) => {
    if (disabled || !startRef.current || e.changedTouches.length !== 1) {
      startRef.current = null;
      return;
    }
    const t = e.changedTouches[0];
    const dir = detectSwipeDirection(t.clientX - startRef.current.x, t.clientY - startRef.current.y);
    startRef.current = null;
    if (dir === 'left') onSwipeLeft?.();
    else if (dir === 'right') onSwipeRight?.();
  };

  return { onTouchStart, onTouchEnd };
}
