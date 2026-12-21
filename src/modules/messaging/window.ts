export const WINDOW_HOURS = 24;
export const AD_WINDOW_DAYS = 7;

export interface WindowStatus {
  open: boolean;
  /** ISO time the window closes (or closed). Null if the customer never wrote. */
  closesAt: string | null;
}

/** Messenger's standard messaging window: 24 h after the last inbound, 7 days when that inbound came from an ad. Closed exactly at the deadline. */
export function windowStatus(lastInboundAt: string | null, fromAd: boolean, now: Date = new Date()): WindowStatus {
  if (!lastInboundAt) return { open: false, closesAt: null };
  const span = fromAd ? AD_WINDOW_DAYS * 24 * 3600_000 : WINDOW_HOURS * 3600_000;
  const closes = new Date(lastInboundAt).getTime() + span;
  return { open: now.getTime() < closes, closesAt: new Date(closes).toISOString() };
}
