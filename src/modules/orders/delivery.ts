/**
 * Delivery fees by postcode (cents). Copied from the storefront's config/delivery-zones.json.
 * Unknown postcode = invoice-only: the order is accepted but the fee is 0 and `known` is false.
 */
const TIERS: { feeCents: number; zones: string[] }[] = [
  { feeCents: 500, zones: ["5111", "5112", "5113", "5114", "5115", "5116", "5117", "5118", "5121"] },
  {
    feeCents: 1000,
    zones: ["5075", "5076", "5086", "5088", "5089", "5090", "5091", "5092", "5093", "5095", "5096", "5097", "5098", "5106", "5108", "5109", "5120", "5125", "5126", "5127", "5351", "5352", "5355"],
  },
  {
    feeCents: 1500,
    zones: ["5000", "5006", "5008", "5009", "5010", "5011", "5012", "5013", "5014", "5015", "5016", "5017", "5018", "5019", "5020", "5021", "5022", "5023", "5025", "5031", "5034", "5035", "5061", "5063", "5064", "5065", "5066", "5067", "5068", "5069", "5070", "5072", "5073", "5074", "5081", "5083", "5085", "5087"],
  },
];

const FEES = new Map<string, number>();
for (const t of TIERS) for (const z of t.zones) FEES.set(z, t.feeCents);

export function extractPostcode(address: string | null | undefined): string | null {
  if (!address) return null;
  const all = [...address.matchAll(/\b(\d{4})\b/g)];
  return all.length ? all[all.length - 1]![1]! : null;
}

export function deliveryFeeFor(address: string | null | undefined): { postcode: string | null; feeCents: number; known: boolean } {
  const postcode = extractPostcode(address);
  const fee = postcode ? FEES.get(postcode) : undefined;
  return { postcode, feeCents: fee ?? 0, known: fee !== undefined };
}
