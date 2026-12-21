/**
 * Product catalogue used for manual orders and batch labelling.
 * Mirrors the storefront's slugs (bonne-sante/lib/products.ts). Prices are in cents.
 * Later this can be fetched from the storefront; keeping it local avoids a runtime dependency.
 */
export interface CatalogVariant { id: string; name: string; priceCents: number }
export interface CatalogProduct {
  slug: string;
  name: string;
  /** Three letters used in batch numbers. */
  code: string;
  category: "fresh-meals" | "treats" | "pup-cakes" | "bundles";
  priceCents: number;
  variants?: CatalogVariant[];
}

export const CATALOG: CatalogProduct[] = [
  { slug: "original", name: "Original Bonne Santé (meal)", code: "ORG", category: "fresh-meals", priceCents: 1100 },
  { slug: "meatloaf", name: "Meatloaf", code: "MLF", category: "fresh-meals", priceCents: 500 },
  {
    slug: "grain-free", name: "Grain Free", code: "GRF", category: "fresh-meals", priceCents: 800,
    variants: [
      { id: "meatloaves", name: "Meatloaves (pack of 2)", priceCents: 800 },
      { id: "meatballs", name: "Meatballs (pack of 10)", priceCents: 1000 },
    ],
  },
  {
    slug: "dental-sticks", name: "Dental Sticks", code: "DNT", category: "treats", priceCents: 500,
    variants: [{ id: "small", name: "Small (8 pack)", priceCents: 500 }, { id: "large", name: "Large (6 pack)", priceCents: 1000 }],
  },
  { slug: "blueberry-treats", name: "Blueberry Treats", code: "BLU", category: "treats", priceCents: 500 },
  {
    slug: "training-treats", name: "Training Treats", code: "TRN", category: "treats", priceCents: 300,
    variants: [
      { id: "small", name: "Small (30g bag)", priceCents: 300 },
      { id: "large", name: "Large (50g bag)", priceCents: 500 },
      { id: "4-pack", name: "4-Pack (4×30g bags)", priceCents: 1000 },
    ],
  },
  {
    slug: "doughnuts", name: "Doughnuts", code: "DNU", category: "treats", priceCents: 450,
    variants: [{ id: "single", name: "Single", priceCents: 450 }, { id: "4-pack", name: "4 Pack", priceCents: 1500 }],
  },
  {
    slug: "sardine-pods", name: "Sardine Pods", code: "SRD", category: "treats", priceCents: 500,
    variants: [{ id: "small", name: "Small (100g bag)", priceCents: 500 }, { id: "large", name: "Large (500g bag)", priceCents: 2000 }],
  },
  { slug: "pup-cakes", name: "Winnie's Pup Cakes", code: "PUP", category: "pup-cakes", priceCents: 1000 },
  { slug: "try-us-pack", name: "Try Us Pack", code: "TRY", category: "bundles", priceCents: 7500 },
];

export function findProduct(slug: string): CatalogProduct | undefined {
  return CATALOG.find((p) => p.slug === slug);
}
