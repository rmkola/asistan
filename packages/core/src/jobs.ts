import type { JobStatus } from './types.js';

export interface JobItemLike {
  kind: 'product' | 'service';
  qty: number;
  unitPriceKurus: number;
}

/** Is toplami: iscilik + parcalar/hizmet kalemleri (kurus). */
export function computeJobTotal(laborKurus: number, items: JobItemLike[]): number {
  return laborKurus + items.reduce((sum, item) => sum + Math.round(item.qty * item.unitPriceKurus), 0);
}

const ALLOWED_TRANSITIONS: Record<JobStatus, JobStatus[]> = {
  open: ['in_progress', 'done', 'cancelled'],
  in_progress: ['done', 'cancelled', 'open'],
  done: ['in_progress'],
  cancelled: ['open'],
};

export function canTransitionJob(from: JobStatus, to: JobStatus): boolean {
  return ALLOWED_TRANSITIONS[from].includes(to);
}

export interface JobCloseResult {
  status: JobStatus;
  closedAt: string | null;
}

export function transitionJob(status: JobStatus, to: JobStatus, nowIso: string): JobCloseResult {
  if (!canTransitionJob(status, to)) {
    throw new Error(`Is durumu ${status} -> ${to} olarak degistirilemez`);
  }
  return { status: to, closedAt: to === 'done' ? nowIso : null };
}
