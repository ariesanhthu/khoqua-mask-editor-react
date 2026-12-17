import { randomUUID } from 'node:crypto';
import type { AnnotationPolygon, AnnotationState } from '@/types';

export const PLAN_TTL_MS = 10 * 60 * 1000;

export interface Plan {
  planId: string;
  fileId: string;
  externalKey: string;
  /** Origin of the app the plan was computed against (a plan never applies to another server). */
  baseUrl: string;
  baseRevision: number;
  baseState: AnnotationState;
  before: AnnotationPolygon[];
  after: AnnotationPolygon[];
  summary: string;
  /** The edit list (or `[{ op: 'undo', write_id }]`) kept for the write log. */
  ops: unknown[];
  /** Set when the plan reverses an earlier write. */
  undoOf?: string;
  createdAt: number;
  expiresAt: number;
}

export type TakeResult =
  | { plan: Plan }
  | { error: string };

/** In-memory plans: 10 minute expiry, single use (taken before any HTTP write, even if the write then fails). */
export class PlanStore {
  private plans = new Map<string, Plan & { used: boolean }>();
  private now: () => number;
  private ttlMs: number;

  constructor(options: { now?: () => number; ttlMs?: number } = {}) {
    this.now = options.now ?? Date.now;
    this.ttlMs = options.ttlMs ?? PLAN_TTL_MS;
  }

  add(plan: Omit<Plan, 'planId' | 'createdAt' | 'expiresAt'>): Plan {
    this.prune();
    const createdAt = this.now();
    const stored = { ...plan, planId: randomUUID(), createdAt, expiresAt: createdAt + this.ttlMs, used: false };
    this.plans.set(stored.planId, stored);
    const { used: _used, ...result } = stored;
    return result;
  }

  /** Marks the plan used and returns it, or says why it cannot be applied. */
  take(planId: string): TakeResult {
    const stored = this.plans.get(planId);
    if (!stored) return { error: `plan ${planId} is unknown (plans live in memory and are lost when the MCP server restarts)` };
    if (stored.used) return { error: `plan ${planId} was already applied or attempted; a plan applies at most once` };
    if (this.now() > stored.expiresAt) return { error: `plan ${planId} expired (plans are valid for ${Math.round(this.ttlMs / 60000)} minutes)` };
    stored.used = true;
    const { used: _used, ...plan } = stored;
    return { plan };
  }

  private prune() {
    const cutoff = this.now() - this.ttlMs;
    for (const [id, plan] of this.plans) if (plan.expiresAt < cutoff) this.plans.delete(id);
  }
}
