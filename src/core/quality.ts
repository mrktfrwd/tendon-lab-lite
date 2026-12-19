/**
 * Quality tiers & URL overrides (synthesized from Colosseum & Slackwater).
 * Supports ?quality=low|medium|high|ultra, ?aa=0|2|4, ?pr=1..2, ?sharp=0..2.
 */
export type QualityTier = 'low' | 'medium' | 'high' | 'ultra';

export interface QualitySpec {
  tier: QualityTier;
  shadowSize: number;
  msaa: number;
  pixelCap: number;
  ao: number;
  contact: number;
  sharpen: number;
}

export const QUALITY_TIERS: Record<QualityTier, QualitySpec> = {
  low:    { tier: 'low',    shadowSize: 1024, msaa: 2, pixelCap: 1.0,  ao: 0.0,  contact: 0.0,  sharpen: 0.9 },
  medium: { tier: 'medium', shadowSize: 2048, msaa: 2, pixelCap: 1.25, ao: 0.78, contact: 0.50, sharpen: 1.1 },
  high:   { tier: 'high',   shadowSize: 2048, msaa: 4, pixelCap: 1.5,  ao: 0.90, contact: 0.68, sharpen: 1.25 },
  ultra:  { tier: 'ultra',  shadowSize: 4096, msaa: 4, pixelCap: 2.0,  ao: 0.92, contact: 0.72, sharpen: 1.25 },
};

export function resolveQuality(search: string, defaultTier: QualityTier = 'high'): QualitySpec {
  const q = new URLSearchParams(search);
  const req = q.get('quality') as QualityTier | null;
  const base = req && req in QUALITY_TIERS ? QUALITY_TIERS[req] : QUALITY_TIERS[defaultTier];
  const out = { ...base };
  const num = (k: string) => (q.has(k) && Number.isFinite(Number(q.get(k))) ? Number(q.get(k)) : null);
  const aa = num('aa'); if (aa !== null) out.msaa = Math.max(0, Math.min(8, Math.round(aa)));
  const pr = num('pr'); if (pr !== null) out.pixelCap = Math.max(0.5, Math.min(3, pr));
  const sh = num('sharp'); if (sh !== null) out.sharpen = Math.max(0, Math.min(2.5, sh));
  return out;
}
