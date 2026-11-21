import { z } from "zod";

// Shapes of each editable content section. The website and admin panel use the same shapes.
const text = (max = 300) => z.string().trim().max(max);
const color = z.string().regex(/^#[0-9a-fA-F]{6}$/, "Use a hex colour like #F2E94E");
const url = z.union([z.literal(""), z.string().url().max(500)]);
// Uploaded images are served by this API under /uploads/...
const image = z.union([z.literal(""), z.string().regex(/^\/uploads\/[\w.-]+$/, "Pick an image from the media library")]);

const seoEntry = z.object({ title: text(120).min(1), description: text(300).min(1) });
const faq = z.object({ q: text(200).min(1), a: text(1000).min(1) });

export const schemas = {
  site: z.object({
    tagline: text(120).min(1),
    description: text(400).min(1),
    footerBlurb: text(300),
    email: text(200),
    whatsappNumber: z.string().trim().regex(/^\+?[\d\s()-]{0,20}$/, "Digits only, with country code"),
    whatsappDisplay: text(40),
    instagramHandle: text(80),
    instagramUrl: url,
    linkedinName: text(120),
    linkedinUrl: url,
    responseTime: text(80),
    budgets: z.array(text(80).min(1)).max(10),
  }),
  services: z
    .array(
      z.object({
        slug: z.string(),
        number: z.string(),
        name: text(80).min(1),
        shortName: text(60).min(1),
        cardName: text(80).min(1),
        cardBlurb: text(200).min(1),
        seoTitle: text(120).min(1),
        serviceType: text(80).min(1),
        headline: z.object({ lead: text(120).min(1), highlight: text(120) }),
        summary: text(400).min(1),
        faqs: z.array(faq).max(12),
      }),
    )
    .length(8),
  process: z.array(z.object({ n: text(4), title: text(40).min(1), text: text(200).min(1) })).length(6),
  work: z.object({
    categories: z.array(text(40).min(1)).min(1).max(12),
    items: z
      .array(
        z.object({
          id: z.string().regex(/^[\w-]{1,40}$/),
          cat: text(40).min(1),
          kind: text(40),
          line: text(80),
          title: text(80),
          bg: color,
          fg: color,
          h: z.number().int().min(300).max(700),
          image,
          imageAlt: text(160),
        }),
      )
      .max(60),
  }),
  seo: z.object({ home: seoEntry, about: seoEntry, work: seoEntry, contact: seoEntry }),
  legal: z.object({ privacy: text(20000), terms: text(20000) }),
};

export const CONTENT_KEYS = Object.keys(schemas);

/** Extra rules that span fields. Returns an error message or null. */
export function crossCheck(key, data, current) {
  if (key === "services") {
    // Pages are fixed per service: slugs and order can't change.
    const want = current.map((s) => s.slug).join(",");
    if (data.map((s) => s.slug).join(",") !== want) return "Services can be edited but not added, removed or reordered.";
  }
  if (key === "work") {
    const cats = new Set(data.categories);
    const bad = data.items.find((i) => !cats.has(i.cat));
    if (bad) return `Item "${bad.line || bad.id}" uses category "${bad.cat}", which is not in the category list.`;
    const ids = new Set();
    for (const i of data.items) {
      if (ids.has(i.id)) return `Duplicate item id ${i.id}.`;
      ids.add(i.id);
    }
  }
  return null;
}
