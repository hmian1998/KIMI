interface PerformanceSample {
  name: string;
  durationMs: number;
  recordedAt: string;
}

declare global {
  interface Window {
    __bmpPerfSamples?: PerformanceSample[];
  }
}

const SLOW_OPERATION_THRESHOLD_MS = 250;
const MAX_PERF_SAMPLES = 50;

export async function trackAsyncOperation<T>(name: string, operation: () => Promise<T>): Promise<T> {
  const start =
    typeof performance !== 'undefined' && typeof performance.now === 'function'
      ? performance.now()
      : Date.now();

  try {
    return await operation();
  } finally {
    const end =
      typeof performance !== 'undefined' && typeof performance.now === 'function'
        ? performance.now()
        : Date.now();
    const durationMs = Math.max(0, end - start);

    if (typeof window !== 'undefined') {
      const nextSample: PerformanceSample = {
        name,
        durationMs: Math.round(durationMs),
        recordedAt: new Date().toISOString()
      };
      const previous = window.__bmpPerfSamples ?? [];
      window.__bmpPerfSamples = [...previous.slice(-(MAX_PERF_SAMPLES - 1)), nextSample];
    }

    if (durationMs >= SLOW_OPERATION_THRESHOLD_MS && typeof console !== 'undefined') {
      console.info(`[perf] ${name}: ${durationMs.toFixed(0)}ms`);
    }
  }
}
