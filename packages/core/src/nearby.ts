export interface NearbyCandidate {
  cariId: string;
  name: string;
  phone?: string | null;
  address?: string | null;
  latitude: number;
  longitude: number;
  balanceKurus: number;
  lastVisitAt?: string | null;
  lastSaleAt?: string | null;
}

export interface NearbyRecommendation extends NearbyCandidate {
  distanceKm: number;
  score: number;
  reason: string;
}

export function haversineKm(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return 6371 * 2 * Math.asin(Math.sqrt(a));
}

/**
 * Tavsiye puani: borclu olma (40) + 14 gundur ziyaret edilmemis/ilk ziyaret (20)
 * + mesafe yakinligi (en fazla 30). SQL nearby_customers ile ayni.
 */
export function scoreCandidate(
  candidate: Pick<NearbyCandidate, 'balanceKurus' | 'lastVisitAt'>,
  distanceKm: number,
  now: Date = new Date(),
): number {
  let score = 0;
  if (candidate.balanceKurus > 0) score += 40;
  const staleBefore = now.getTime() - 14 * 86400000;
  if (!candidate.lastVisitAt || new Date(candidate.lastVisitAt).getTime() < staleBefore) score += 20;
  score += Math.max(0, 30 - distanceKm * 3);
  return Math.round(score * 100) / 100;
}

export function recommendationReason(candidate: Pick<NearbyCandidate, 'balanceKurus' | 'lastVisitAt'>, now: Date = new Date()): string {
  const parts: string[] = [];
  if (candidate.balanceKurus > 0) parts.push('borcu var');
  const staleBefore = now.getTime() - 14 * 86400000;
  if (!candidate.lastVisitAt || new Date(candidate.lastVisitAt).getTime() < staleBefore) {
    parts.push(candidate.lastVisitAt ? 'uzun suredir ziyaret edilmedi' : 'hic ziyaret edilmedi');
  }
  return parts.length ? parts.join(', ') : 'yakininda';
}

export function recommendNearby(
  candidates: NearbyCandidate[],
  lat: number,
  lng: number,
  options: { radiusKm?: number; limit?: number; now?: Date } = {},
): NearbyRecommendation[] {
  const radiusKm = options.radiusKm ?? 10;
  const limit = options.limit ?? 20;
  const now = options.now ?? new Date();

  return candidates
    .map((c) => {
      const distanceKm = haversineKm(lat, lng, c.latitude, c.longitude);
      return {
        ...c,
        distanceKm: Math.round(distanceKm * 100) / 100,
        score: scoreCandidate(c, distanceKm, now),
        reason: recommendationReason(c, now),
      };
    })
    .filter((c) => c.distanceKm <= radiusKm)
    .sort((a, b) => (b.score !== a.score ? b.score - a.score : a.distanceKm - b.distanceKm))
    .slice(0, limit);
}
