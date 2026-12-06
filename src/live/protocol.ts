import { parameterRanges } from './tracking';

export class LivePose {
  private received = -Infinity;
  private params: Record<string, number> = {};
  private weight = 0;

  receive(input: unknown, now: number): boolean {
    if (!input || typeof input !== 'object') return false;
    const raw = (input as { params?: unknown }).params;
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return false;

    const clean: Record<string, number> = {};
    for (const [key, value] of Object.entries(raw)) {
      const range = parameterRanges.get(key);
      if (!range || typeof value !== 'number' || !Number.isFinite(value)) continue;
      clean[key] = Math.max(range[0], Math.min(range[1], value));
    }
    if (!Object.keys(clean).length) return false;
    this.params = clean;
    this.received = now;
    return true;
  }

  sample(now: number, dt: number) {
    const active = now - this.received <= 1000;
    this.weight = active ? 1 : this.weight * Math.exp(-Math.max(0, dt) / 0.2);
    if (this.weight < 0.005) this.weight = 0;
    return { active, params: this.params, weight: this.weight };
  }
}
