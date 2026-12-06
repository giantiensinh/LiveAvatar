import type { FaceResult } from './tracking';

export type TrackingWorkerMessage =
  | { type: 'ready' | 'delegate'; delegate: 'GPU' | 'CPU' }
  | { type: 'result'; result: FaceResult; elapsed: number }
  | { type: 'consumed' | 'tick' | 'error' };

export function createTrackingWorker(url = '/mediapipe/tracking-worker.js'): Worker {
  return new Worker(url);
}
