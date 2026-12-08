/**
 * The console's URL map.
 *
 * One module because three places have to agree on it: the route segments under
 * src/app/, the sidebar that links into them, and the views that push a new URL
 * when you drill into something. A slug typed twice is a 404 nobody notices
 * until they share the link.
 *
 * URLs carry NAVIGATION only — which report, which prime, which month, which
 * ref code. Filters, sort and search stay in component state: they are how you
 * are reading a page, not which page it is, and a URL that changes on every
 * keystroke is worse than one that does not.
 */
import { FLAGS, type Flags } from "./flags.ts";

export type Section = "daily-revenue" | "ssr" | "sky-total" | "buybacks" | "prime";

export interface SectionRoute {
  key: Section;
  /** First path segment. Spelled out — these are meant to be read and shared. */
  slug: string;
  label: string;
  /** What the header credits as the source of the figures. */
  source: string;
  /** Sections without a flag are always reachable; see src/lib/flags.ts. */
  flag?: keyof Flags;
}

export const SECTIONS: SectionRoute[] = [
  {
    key: "ssr",
    slug: "prime-agent-revenues",
    // Both settlement revenues and distribution rewards belong to this report.
    label: "Prime Agent Revenues",
    source: "soter · settlement-reports · distribution rewards",
  },
  {
    key: "daily-revenue",
    slug: "daily-revenue",
    label: "Daily Revenue",
    source: "settle-api · supply-side allocations",
    flag: "dailyRevenue",
  },
  {
    key: "sky-total",
    slug: "sky-total",
    label: "Sky Net Revenue",
    source: "soter · settlement-reports · sky_total",
    flag: "skyTotalNetRevenue",
  },
  {
    key: "buybacks",
    slug: "buybacks",
    label: "Smart Burn Engine",
    source: "soter · settlement-reports · tmf",
    flag: "buybacks",
  },
  {
    key: "prime",
    slug: "prime-payments",
    label: "Prime Payments",
    source: "prime/payments.csv",
    flag: "primePayments",
  },
];

/** Reachable in this build. Flags are build-time, so this settles at load. */
export const VISIBLE_SECTIONS = SECTIONS.filter((s) => !s.flag || FLAGS[s.flag]);

export const isVisible = (key: Section) => VISIBLE_SECTIONS.some((s) => s.key === key);

const bySlug = new Map(SECTIONS.map((s) => [s.slug, s]));

/** The section a pathname belongs to, or undefined for an unknown one. */
export function sectionFromPath(pathname: string): SectionRoute | undefined {
  return bySlug.get(pathname.split("/").filter(Boolean)[0] ?? "");
}

const slugOf = (key: Section) => SECTIONS.find((s) => s.key === key)!.slug;

/** The section landing pages, and every drill-down inside them. */
export const paths = {
  /**
   * Where `/` lands: whatever the nav lists first, rather than a section named
   * here. Reordering SECTIONS then moves the landing page with it, instead of
   * leaving the root pointing at the second item — and a section hidden by its
   * flag can never become the destination, because it is not in the list.
   */
  home: `/${(VISIBLE_SECTIONS[0] ?? SECTIONS[0]).slug}`,

  ssr: () => `/${slugOf("ssr")}`,
  /** A prime's settlement; without a month, its latest. */
  ssrPartner: (partner: string, month?: string) =>
    month ? `/${slugOf("ssr")}/${partner}/${month}` : `/${slugOf("ssr")}/${partner}`,

  skyTotal: (month?: string) =>
    month ? `/${slugOf("sky-total")}/${month}` : `/${slugOf("sky-total")}`,

  /** The ledger at a granularity; monthly is the default and stays bare. */
  buybacks: (granularity?: string) =>
    granularity && granularity !== "monthly"
      ? `/${slugOf("buybacks")}/${granularity}`
      : `/${slugOf("buybacks")}`,

  /** Allocation revenue drill-down. Without a month the link is bare (with an
   * optional prime) and the server redirects to the latest daily month, so a
   * prerendered or client-rendered link never freezes a month in its href. */
  dailyRevenue: (month?: string, prime?: string, allocation?: string) =>
    month
      ? `/${slugOf("daily-revenue")}/${encodeURIComponent(month)}` +
        (prime ? `/${encodeURIComponent(prime)}` : "") +
        (prime && allocation ? `/${encodeURIComponent(allocation)}` : "")
      : `/${slugOf("daily-revenue")}` + (prime ? `/${encodeURIComponent(prime)}` : ""),

  /** Monthly venue yields; without a month, the bare route resolves the newest
   * completed month that has a publication (server side). */
  monthlyAllocations: (month?: string, prime?: string, venue?: string) =>
    `/prime-agent-revenues/yields` +
    (month ? `/${encodeURIComponent(month)}` : "") +
    (prime ? `/${encodeURIComponent(prime)}` : "") +
    (prime && venue ? `/${encodeURIComponent(venue)}` : ""),

  prime: () => `/${slugOf("prime")}`,
};

/** `YYYY-MM`, the shape every month segment takes. */
export const isMonthSegment = (v: string) => /^\d{4}-\d{2}$/.test(v);
