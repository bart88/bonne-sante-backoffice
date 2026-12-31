import { Badge } from "../../../ui/components";
export type { Batch } from "../schemas.ts";
import type { Batch } from "../schemas.ts";

export function BatchStatus(props: { batch: Batch }) {
  return props.batch.voided
    ? <Badge text="void" />
    : props.batch.remaining <= 0
      ? <Badge text="sold out" kind="info" />
      : <Badge text="active" kind="ok" />;
}

export const isoDay = (offsetDays = 0): string => new Date(Date.now() + offsetDays * 86400000).toISOString().slice(0, 10);
