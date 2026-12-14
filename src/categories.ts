/**
 * Category hubs published in the TreatmentsWise header and footer.
 * Descriptions are the nav subtitles on review pages.
 */
export interface Category {
  /** Short id used on the reviews directory (`data-category`). */
  id: string;
  /** URL slug, for example `hair-loss-treatments`. */
  slug: string;
  name: string;
  description: string;
  hub_url: string;
  reviews_url: string;
}

export const CATEGORIES: readonly Category[] = [
  {
    id: "weight-loss",
    slug: "weight-loss-treatments",
    name: "Weight loss",
    description: "Programs, medication and costs",
    hub_url: "https://treatmentswise.com/weight-loss-treatments/",
    reviews_url: "https://treatmentswise.com/weight-loss-treatments/reviews/",
  },
  {
    id: "ed",
    slug: "ed-treatments",
    name: "ED treatments",
    description: "Options, orders and ongoing care",
    hub_url: "https://treatmentswise.com/ed-treatments/",
    reviews_url: "https://treatmentswise.com/ed-treatments/reviews/",
  },
  {
    id: "testosterone",
    slug: "testosterone-replacement-therapy",
    name: "Testosterone / TRT",
    description: "Testing, visits and follow-up",
    hub_url: "https://treatmentswise.com/testosterone-replacement-therapy/",
    reviews_url:
      "https://treatmentswise.com/testosterone-replacement-therapy/reviews/",
  },
  {
    id: "hormone",
    slug: "hormone-replacement-therapy",
    name: "Hormone therapy",
    description: "Care options and membership terms",
    hub_url: "https://treatmentswise.com/hormone-replacement-therapy/",
    reviews_url:
      "https://treatmentswise.com/hormone-replacement-therapy/reviews/",
  },
  {
    id: "hair",
    slug: "hair-loss-treatments",
    name: "Hair loss",
    description: "Products, supply and renewals",
    hub_url: "https://treatmentswise.com/hair-loss-treatments/",
    reviews_url: "https://treatmentswise.com/hair-loss-treatments/reviews/",
  },
  {
    id: "blood",
    slug: "blood-testing",
    name: "Blood testing",
    description: "Panels, collection and repeat tests",
    hub_url: "https://treatmentswise.com/blood-testing/",
    reviews_url: "https://treatmentswise.com/blood-testing/reviews/",
  },
  {
    id: "wellness",
    slug: "advanced-wellness",
    name: "Advanced wellness",
    description: "Services, evidence and commitments",
    hub_url: "https://treatmentswise.com/advanced-wellness/",
    reviews_url: "https://treatmentswise.com/advanced-wellness/reviews/",
  },
];

const ALIASES: Record<string, string> = {
  "weight loss": "weight-loss",
  weight: "weight-loss",
  "glp-1": "weight-loss",
  glp1: "weight-loss",
  ed: "ed",
  "ed treatments": "ed",
  "erectile dysfunction": "ed",
  trt: "testosterone",
  testosterone: "testosterone",
  "testosterone / trt": "testosterone",
  hrt: "hormone",
  hormone: "hormone",
  "hormone therapy": "hormone",
  "hormone replacement": "hormone",
  hair: "hair",
  "hair loss": "hair",
  blood: "blood",
  "blood testing": "blood",
  labs: "blood",
  wellness: "wellness",
  "advanced wellness": "wellness",
};

export function findCategory(input: string): Category | undefined {
  const q = input.trim().toLowerCase().replace(/\/+$/, "");
  if (!q) return undefined;
  const direct = CATEGORIES.find(
    (category) =>
      category.id === q ||
      category.slug === q ||
      category.name.toLowerCase() === q,
  );
  if (direct) return direct;
  const alias = ALIASES[q];
  if (!alias) return undefined;
  return CATEGORIES.find((category) => category.id === alias);
}

export function categoryBySlug(slug: string): Category | undefined {
  return CATEGORIES.find((category) => category.slug === slug);
}
