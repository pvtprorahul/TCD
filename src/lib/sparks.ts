// Lightweight, zero-dependency event bus for crisp flat 2D "Spark Burst" click debris
export interface SparkBurstEvent {
  x: number;
  y: number;
  intensity?: 'normal' | 'strong' | 'subtle';
}

type SparkListener = (evt: SparkBurstEvent) => void;

const listeners = new Set<SparkListener>();

export function subscribeSparkBursts(fn: SparkListener): () => void {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
}

export function triggerSparkBurst(
  x: number,
  y: number,
  intensity: SparkBurstEvent['intensity'] = 'normal',
): void {
  if (typeof window === 'undefined') return;
  const evt: SparkBurstEvent = { x, y, intensity };
  listeners.forEach((fn) => fn(evt));
}

export function triggerSparkFromEvent(
  e: { clientX: number; clientY: number; currentTarget?: EventTarget | null },
  intensity: SparkBurstEvent['intensity'] = 'normal',
): void {
  if (typeof window === 'undefined') return;
  if (e.clientX > 0 || e.clientY > 0) {
    triggerSparkBurst(e.clientX, e.clientY, intensity);
    return;
  }
  const el = e.currentTarget;
  if (el instanceof Element) {
    const rect = el.getBoundingClientRect();
    triggerSparkBurst(rect.left + rect.width / 2, rect.top + rect.height / 2, intensity);
  }
}
