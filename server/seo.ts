import type { Express, Request, Response, NextFunction } from "express";
import { storage } from "./storage";
import type { Resource, FaqItem, LandingPage } from "@shared/schema";

export const BASE_URL = "https://make-frame.com";
const SITE_NAME = "Make-frame";
const DEFAULT_TITLE = "Make-Frame | Branded Social Media Photo Frames for Events";
const DEFAULT_DESCRIPTION =
  "The easiest way for event organizers to turn attendee selfies into branded, shareable social posts. Boost engagement for conferences, exhibitions, concerts, and movements.";
const DEFAULT_IMAGE = `${BASE_URL}/opengraph.png`;

// Search engines, social previews and AI crawlers. AI crawlers do not run JavaScript,
// so they must receive server-rendered HTML or they see an empty page.
const BOT_UA =
  /googlebot|google-inspectiontool|storebot-google|google-extended|googleother|bingbot|bingpreview|slurp|duckduckbot|duckassistbot|baiduspider|yandex(?:bot|images)|applebot|facebookexternalhit|facebookcatalog|meta-externalagent|meta-externalfetcher|twitterbot|linkedinbot|whatsapp|telegrambot|discordbot|slackbot|pinterestbot|redditbot|gptbot|oai-searchbot|chatgpt-user|claudebot|claude-web|claude-user|claude-searchbot|anthropic-ai|perplexitybot|perplexity-user|cohere-ai|ccbot|bytespider|amazonbot|youbot|mistralai-user|diffbot|petalbot|semrushbot|ahrefsbot/i;

export function isBot(userAgent: string | undefined): boolean {
  return BOT_UA.test(userAgent || "");
}

export const escapeHtml = (value: unknown): string =>
  String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");

const stripScripts = (html: string): string =>
  String(html ?? "").replace(/<script[\s\S]*?<\/script>/gi, "");

const absoluteUrl = (value: string): string =>
  value.startsWith("/") ? `${BASE_URL}${value}` : value;

const toIso = (value: Date | string | null | undefined): string | undefined => {
  if (!value) return undefined;
  const d = new Date(value);
  return isNaN(d.getTime()) ? undefined : d.toISOString();
};

const formatDate = (value: Date | string | null | undefined): string => {
  const iso = toIso(value);
  return iso ? iso.slice(0, 10) : "";
};

// ---------- Page metadata (title, description, canonical) ----------

export interface PageMeta {
  title: string;
  description: string;
  canonical: string;
  image?: string;
  ogType?: "website" | "article";
}

const STATIC_META: Record<string, Omit<PageMeta, "canonical">> = {
  "/": { title: DEFAULT_TITLE, description: DEFAULT_DESCRIPTION },
  "/faq": {
    title: "FAQ - Make-frame.com",
    description:
      "Answers to common questions about Make-frame: how the photo frame generator works, frame sizes, embedding, pricing, the badge, and setting up with an AI assistant.",
  },
  "/resources": {
    title: "Resources & Guides for Event Organizers - Make-frame.com",
    description:
      "Articles on event photo frames, attendee advocacy, social sharing and setting up your event page, from the Make-frame team.",
  },
  "/contacts": {
    title: "Contact Make-frame.com",
    description: "Contact the Make-frame team about photo frames for your event, pricing or integration.",
  },
  "/privacy": {
    title: "Privacy Policy - Make-frame.com",
    description: "How Make-frame collects, uses and protects personal data.",
  },
  "/terms": {
    title: "Terms of Service - Make-frame.com",
    description: "Terms of service for using Make-frame.com.",
  },
};

const normalizePath = (p: string): string => {
  const clean = p.split("?")[0].split("#")[0];
  return clean.length > 1 ? clean.replace(/\/+$/, "") : clean;
};

export async function getPageMeta(rawPath: string): Promise<PageMeta> {
  const path = normalizePath(rawPath);
  const canonical = `${BASE_URL}${path === "/" ? "/" : path}`;

  // Admin-defined overrides first
  try {
    const seo = await storage.getSeoMetadataByPath(path);
    if (seo) {
      return {
        title: seo.title,
        description: seo.description || DEFAULT_DESCRIPTION,
        canonical: seo.canonicalUrl || canonical,
        image: seo.ogImage ? absoluteUrl(seo.ogImage) : undefined,
      };
    }
  } catch (error) {
    console.error("[seo] seo_metadata lookup failed:", error);
  }

  const articleMatch = path.match(/^\/resources\/([^/]+)$/);
  if (articleMatch) {
    try {
      const resource = await storage.getResourceBySlug(articleMatch[1]);
      if (resource && resource.isPublished) {
        return {
          title: `${resource.metaTitle || resource.title} | Make-frame`,
          description: resource.metaDescription || resource.excerpt || DEFAULT_DESCRIPTION,
          canonical: `${BASE_URL}/resources/${resource.slug}`,
          image: resource.featuredImage ? absoluteUrl(resource.featuredImage) : undefined,
          ogType: "article",
        };
      }
    } catch (error) {
      console.error("[seo] resource lookup failed:", error);
    }
  }

  const lpMatch = path.match(/^\/lp\/([^/]+)$/);
  if (lpMatch) {
    try {
      const page = await storage.getLandingPageBySlug(lpMatch[1]);
      if (page && page.isPublished) {
        return {
          title: page.metaTitle || `${page.title} | Make-frame`,
          description: page.metaDescription || DEFAULT_DESCRIPTION,
          canonical: `${BASE_URL}/lp/${page.slug}`,
        };
      }
    } catch (error) {
      console.error("[seo] landing page lookup failed:", error);
    }
  }

  const known = STATIC_META[path];
  if (known) return { ...known, canonical };
  return { title: DEFAULT_TITLE, description: DEFAULT_DESCRIPTION, canonical };
}

// Rewrites the static head tags of index.html for the requested route so that
// every page (not only the home page) carries its own title, description and canonical.
export function injectHeadMeta(html: string, meta: PageMeta): string {
  const title = escapeHtml(meta.title);
  const description = escapeHtml(meta.description);
  const canonical = escapeHtml(meta.canonical);
  const image = escapeHtml(meta.image || DEFAULT_IMAGE);
  const ogType = meta.ogType || "website";

  const replaceTag = (input: string, pattern: RegExp, replacement: string): string =>
    pattern.test(input) ? input.replace(pattern, replacement) : input;

  let out = html;
  out = replaceTag(out, /<title>[^<]*<\/title>/i, `<title>${title}</title>`);
  out = replaceTag(out, /<meta\s+name="description"\s+content="[^"]*"\s*\/?>/i, `<meta name="description" content="${description}" />`);
  out = replaceTag(out, /<link\s+rel="canonical"\s+href="[^"]*"\s*\/?>/i, `<link rel="canonical" href="${canonical}" />`);
  out = replaceTag(out, /<meta\s+property="og:title"\s+content="[^"]*"\s*\/?>/i, `<meta property="og:title" content="${title}" />`);
  out = replaceTag(out, /<meta\s+property="og:description"\s+content="[^"]*"\s*\/?>/i, `<meta property="og:description" content="${description}" />`);
  out = replaceTag(out, /<meta\s+property="og:type"\s+content="[^"]*"\s*\/?>/i, `<meta property="og:type" content="${ogType}" />`);
  out = replaceTag(out, /<meta\s+property="og:url"\s+content="[^"]*"\s*\/?>/i, `<meta property="og:url" content="${canonical}" />`);
  out = replaceTag(out, /<meta\s+property="og:image"\s+content="[^"]*"\s*\/?>/i, `<meta property="og:image" content="${image}" />`);
  out = replaceTag(out, /<meta\s+name="twitter:title"\s+content="[^"]*"\s*\/?>/i, `<meta name="twitter:title" content="${title}" />`);
  out = replaceTag(out, /<meta\s+name="twitter:description"\s+content="[^"]*"\s*\/?>/i, `<meta name="twitter:description" content="${description}" />`);
  out = replaceTag(out, /<meta\s+name="twitter:image"\s+content="[^"]*"\s*\/?>/i, `<meta name="twitter:image" content="${image}" />`);
  return out;
}

// ---------- Bot HTML (server-rendered, no JavaScript needed) ----------

interface SiteContentShape {
  hero?: { headline?: string; subhead?: string; cta?: { text?: string; href?: string } };
  howItWorks?: Array<{ title?: string; description?: string }>;
  demo?: { headline?: string; subhead?: string };
  useCases?: Array<{ title?: string; description?: string }>;
  pricing?: {
    free?: { title?: string; price?: string; description?: string; features?: string[] };
    premium?: { title?: string; price?: string; annualPrice?: string; annualTotal?: string; description?: string; features?: string[] };
    addOns?: Array<{ size?: string; count?: string; price?: string; perFrame?: string }>;
    addOnsNote?: string;
    fairUsage?: { headline?: string; subhead?: string; points?: Array<{ title?: string; description?: string }> };
  };
}

const organizationJsonLd = {
  "@context": "https://schema.org",
  "@type": "Organization",
  "@id": `${BASE_URL}/#organization`,
  name: SITE_NAME,
  url: BASE_URL,
  logo: `${BASE_URL}/logo.png`,
  description: DEFAULT_DESCRIPTION,
  address: { "@type": "PostalAddress", addressLocality: "Vilnius", addressCountry: "LT" },
  contactPoint: { "@type": "ContactPoint", contactType: "customer service", url: `${BASE_URL}/contacts` },
  sameAs: ["https://x.com/makeframecom", "https://www.linkedin.com/company/make-frame/"],
};

const softwareJsonLd = {
  "@context": "https://schema.org",
  "@type": "SoftwareApplication",
  name: SITE_NAME,
  applicationCategory: "MultimediaApplication",
  operatingSystem: "Web",
  url: BASE_URL,
  description:
    "Self-service photo frame generator for events. Organizers add branded frames, attendees add their photo on a public page and share it. Works with Claude and ChatGPT through an MCP connector.",
  offers: [
    { "@type": "Offer", name: "Free", price: "0", priceCurrency: "USD", description: "200 frames per month with a small Make-frame badge" },
    { "@type": "Offer", name: "Premium", price: "69", priceCurrency: "USD", description: "750 frames per month, no badge, rollover" },
  ],
  featureList: [
    "Branded photo frames (square, story, profile)",
    "Face detection and automatic centering",
    "Public event page and iframe embed",
    "Theme and text editor",
    "AI assistant setup via Claude or ChatGPT (MCP connector)",
    "REST API",
  ],
  publisher: { "@id": `${BASE_URL}/#organization` },
};

const websiteJsonLd = {
  "@context": "https://schema.org",
  "@type": "WebSite",
  name: SITE_NAME,
  url: BASE_URL,
  publisher: { "@id": `${BASE_URL}/#organization` },
};

const breadcrumbJsonLd = (items: Array<{ name: string; url: string }>) => ({
  "@context": "https://schema.org",
  "@type": "BreadcrumbList",
  itemListElement: items.map((item, index) => ({
    "@type": "ListItem",
    position: index + 1,
    name: item.name,
    item: item.url,
  })),
});

function layout(meta: PageMeta, body: string, jsonLd: unknown[]): string {
  const title = escapeHtml(meta.title);
  const description = escapeHtml(meta.description);
  const canonical = escapeHtml(meta.canonical);
  const image = escapeHtml(meta.image || DEFAULT_IMAGE);
  const scripts = jsonLd
    .map((data) => `<script type="application/ld+json">${JSON.stringify(data).replace(/</g, "\\u003c")}</script>`)
    .join("\n  ");

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>${title}</title>
  <meta name="description" content="${description}">
  <link rel="canonical" href="${canonical}">
  <link rel="alternate" type="text/plain" href="${BASE_URL}/llms.txt" title="llms.txt">
  <meta property="og:type" content="${meta.ogType || "website"}">
  <meta property="og:site_name" content="${SITE_NAME}">
  <meta property="og:title" content="${title}">
  <meta property="og:description" content="${description}">
  <meta property="og:url" content="${canonical}">
  <meta property="og:image" content="${image}">
  <meta property="og:image:width" content="1200">
  <meta property="og:image:height" content="630">
  <meta name="twitter:card" content="summary_large_image">
  <meta name="twitter:site" content="@makeframecom">
  <meta name="twitter:title" content="${title}">
  <meta name="twitter:description" content="${description}">
  <meta name="twitter:image" content="${image}">
  ${scripts}
</head>
<body>
  <header>
    <nav aria-label="Main">
      <a href="${BASE_URL}/">Make-frame.com</a>
      <a href="https://app.make-frame.com/demo">Demo</a>
      <a href="${BASE_URL}/#pricing">Pricing</a>
      <a href="${BASE_URL}/faq">FAQ</a>
      <a href="${BASE_URL}/resources">Resources</a>
      <a href="https://app.make-frame.com/login">Sign in</a>
      <a href="https://app.make-frame.com/register">Get Started Free</a>
    </nav>
  </header>
  <main>
${body}
  </main>
  <footer>
    <p>Make-frame.com is operated by UAB ALL DIGITAL GROUP, Vilnius, Lithuania.</p>
    <nav aria-label="Footer">
      <a href="${BASE_URL}/contacts">Contacts</a>
      <a href="${BASE_URL}/terms">Terms</a>
      <a href="${BASE_URL}/privacy">Privacy</a>
      <a href="${BASE_URL}/llms.txt">llms.txt</a>
      <a href="https://app.make-frame.com/api/v1/openapi.json">API</a>
      <a href="https://x.com/makeframecom">X</a>
      <a href="https://www.linkedin.com/company/make-frame/">LinkedIn</a>
    </nav>
  </footer>
</body>
</html>`;
}

const list = (items: string[] | undefined): string =>
  items && items.length ? `<ul>${items.map((i) => `<li>${escapeHtml(i)}</li>`).join("")}</ul>` : "";

async function renderHome(meta: PageMeta): Promise<string> {
  const stored = await storage.getSiteContent();
  const c = (stored?.content || {}) as SiteContentShape;
  const faqs = (await storage.getPublishedFaqItems()).slice(0, 8);

  const parts: string[] = [];
  parts.push(`<section id="hero">
  <h1>${escapeHtml(c.hero?.headline || "Branded photo frames for events")}</h1>
  <p>${escapeHtml(c.hero?.subhead || DEFAULT_DESCRIPTION)}</p>
  <p><a href="https://app.make-frame.com/register">Get Started Free</a> <a href="https://app.make-frame.com/demo">View Demo</a></p>
</section>`);

  if (c.howItWorks?.length) {
    parts.push(`<section id="features">
  <h2>How it works</h2>
  <ol>${c.howItWorks.map((s) => `<li><strong>${escapeHtml(s.title)}</strong> ${escapeHtml(s.description)}</li>`).join("")}</ol>
</section>`);
  }

  parts.push(`<section id="ai-assistant">
  <h2>Set up with Claude or ChatGPT</h2>
  <p>Make-frame works as a connector for Claude and ChatGPT (and Claude Code, Cursor, VS Code) through the Model Context Protocol. Connect it once with OAuth, describe your event, and the assistant creates the frames, sets the page colors and texts, adds a banner and answers questions about Make-frame. It cannot buy frames, change your plan or see payments. Connector address: <code>https://app.make-frame.com/mcp</code>. <a href="${BASE_URL}/resources/set-up-your-event-page-with-claude-or-chatgpt">Read the guide</a>.</p>
</section>`);

  if (c.useCases?.length) {
    parts.push(`<section id="use-cases">
  <h2>Built for every event</h2>
  ${c.useCases.map((u) => `<h3>${escapeHtml(u.title)}</h3><p>${escapeHtml(u.description)}</p>`).join("\n  ")}
</section>`);
  }

  const p = c.pricing;
  if (p) {
    const addOns = p.addOns?.length
      ? `<h3>Extra Frame Packages</h3><ul>${p.addOns.map((a) => `<li>${escapeHtml(a.size)}: ${escapeHtml(a.count)} for ${escapeHtml(a.price)} (${escapeHtml(a.perFrame)})</li>`).join("")}</ul><p>${escapeHtml(p.addOnsNote || "")}</p>`
      : "";
    const fair = p.fairUsage?.points?.length
      ? `<h3>${escapeHtml(p.fairUsage.headline || "Fair usage")}</h3>${p.fairUsage.points.map((pt) => `<p><strong>${escapeHtml(pt.title)}</strong> ${escapeHtml(pt.description)}</p>`).join("")}`
      : "";
    parts.push(`<section id="pricing">
  <h2>Pricing</h2>
  <h3>${escapeHtml(p.free?.title || "Free")}: ${escapeHtml(p.free?.price || "$0")} per month</h3>
  <p>${escapeHtml(p.free?.description || "")}</p>
  ${list(p.free?.features)}
  <h3>${escapeHtml(p.premium?.title || "Premium")}: ${escapeHtml(p.premium?.price || "$69")} per month${p.premium?.annualTotal ? ` or ${escapeHtml(p.premium.annualTotal)} per year` : ""}</h3>
  <p>${escapeHtml(p.premium?.description || "")}</p>
  ${list(p.premium?.features)}
  ${addOns}
  ${fair}
</section>`);
  }

  if (faqs.length) {
    parts.push(`<section id="faq">
  <h2>Frequently asked questions</h2>
  ${faqs.map((f) => `<h3>${escapeHtml(f.question)}</h3><p>${escapeHtml(f.answer)}</p>`).join("\n  ")}
  <p><a href="${BASE_URL}/faq">All questions</a></p>
</section>`);
  }

  return layout(meta, parts.join("\n"), [organizationJsonLd, softwareJsonLd, websiteJsonLd]);
}

async function renderFaq(meta: PageMeta): Promise<string> {
  const items = await storage.getPublishedFaqItems();
  const groups = new Map<string, FaqItem[]>();
  for (const item of items) {
    const arr = groups.get(item.category) || [];
    arr.push(item);
    groups.set(item.category, arr);
  }

  const body = `<h1>Frequently Asked Questions</h1>
<p>${escapeHtml(meta.description)}</p>
${Array.from(groups.entries())
  .map(
    ([category, faqs]) => `<section>
  <h2>${escapeHtml(category)}</h2>
  ${faqs.map((f) => `<h3>${escapeHtml(f.question)}</h3><p>${escapeHtml(f.answer)}</p>`).join("\n  ")}
</section>`,
  )
  .join("\n")}`;

  const faqJsonLd = {
    "@context": "https://schema.org",
    "@type": "FAQPage",
    mainEntity: items.map((f) => ({
      "@type": "Question",
      name: f.question,
      acceptedAnswer: { "@type": "Answer", text: f.answer },
    })),
  };

  return layout(meta, body, [
    faqJsonLd,
    breadcrumbJsonLd([
      { name: "Home", url: `${BASE_URL}/` },
      { name: "FAQ", url: `${BASE_URL}/faq` },
    ]),
  ]);
}

async function renderResourcesList(meta: PageMeta): Promise<string> {
  const items = await storage.getPublishedResources();
  const body = `<h1>Resources &amp; Guides</h1>
<p>${escapeHtml(meta.description)}</p>
${items
  .map(
    (r) => `<article>
  <h2><a href="${BASE_URL}/resources/${escapeHtml(r.slug)}">${escapeHtml(r.title)}</a></h2>
  <p><time datetime="${escapeHtml(formatDate(r.publishedAt))}">${escapeHtml(formatDate(r.publishedAt))}</time></p>
  <p>${escapeHtml(r.excerpt || "")}</p>
</article>`,
  )
  .join("\n")}`;

  const listJsonLd = {
    "@context": "https://schema.org",
    "@type": "CollectionPage",
    name: "Resources & Guides",
    url: `${BASE_URL}/resources`,
    mainEntity: {
      "@type": "ItemList",
      itemListElement: items.map((r, index) => ({
        "@type": "ListItem",
        position: index + 1,
        url: `${BASE_URL}/resources/${r.slug}`,
        name: r.title,
      })),
    },
  };

  return layout(meta, body, [
    listJsonLd,
    breadcrumbJsonLd([
      { name: "Home", url: `${BASE_URL}/` },
      { name: "Resources", url: `${BASE_URL}/resources` },
    ]),
  ]);
}

async function renderArticle(meta: PageMeta, resource: Resource): Promise<string> {
  const all = await storage.getPublishedResources();
  const related = all.filter((r) => r.id !== resource.id).slice(0, 3);
  const image = resource.featuredImage ? absoluteUrl(resource.featuredImage) : DEFAULT_IMAGE;
  const url = `${BASE_URL}/resources/${resource.slug}`;

  const takeaways = resource.keyTakeaways
    ? `<section aria-label="Key takeaways"><h2>Key takeaways</h2><p>${escapeHtml(resource.keyTakeaways).replace(/\n/g, "<br>")}</p></section>`
    : "";

  const body = `<article>
  <h1>${escapeHtml(resource.title)}</h1>
  <p><time datetime="${escapeHtml(formatDate(resource.publishedAt))}">${escapeHtml(formatDate(resource.publishedAt))}</time></p>
  ${resource.featuredImage ? `<img src="${escapeHtml(image)}" alt="${escapeHtml(resource.featuredImageAlt || resource.title)}">` : ""}
  ${takeaways}
  <div>${stripScripts(resource.content)}</div>
</article>
${
  related.length
    ? `<aside aria-label="Related articles">
  <h2>More from Make-frame</h2>
  <ul>${related.map((r) => `<li><a href="${BASE_URL}/resources/${escapeHtml(r.slug)}">${escapeHtml(r.title)}</a></li>`).join("")}</ul>
</aside>`
    : ""
}`;

  const articleJsonLd = {
    "@context": "https://schema.org",
    "@type": "Article",
    headline: resource.title,
    description: meta.description,
    image,
    datePublished: toIso(resource.publishedAt),
    dateModified: toIso(resource.updatedAt),
    author: { "@type": "Organization", name: SITE_NAME, url: BASE_URL },
    publisher: { "@type": "Organization", name: SITE_NAME, url: BASE_URL, logo: { "@type": "ImageObject", url: `${BASE_URL}/logo.png` } },
    mainEntityOfPage: { "@type": "WebPage", "@id": url },
  };

  return layout(meta, body, [
    articleJsonLd,
    breadcrumbJsonLd([
      { name: "Home", url: `${BASE_URL}/` },
      { name: "Resources", url: `${BASE_URL}/resources` },
      { name: resource.title, url },
    ]),
  ]);
}

function renderLandingPage(meta: PageMeta, page: LandingPage): string {
  const body = `<article>
  <h1>${escapeHtml(page.title)}</h1>
  <div>${stripScripts(page.htmlContent)}</div>
</article>`;
  return layout(meta, body, [organizationJsonLd]);
}

// ---------- Express wiring ----------

export function registerBotRoutes(app: Express) {
  const botOnly =
    (render: (req: Request, meta: PageMeta) => Promise<string | null>) =>
    async (req: Request, res: Response, next: NextFunction) => {
      if (!isBot(req.headers["user-agent"])) return next();
      try {
        const meta = await getPageMeta(req.path);
        const html = await render(req, meta);
        if (html === null) return next();
        res.setHeader("Link", `<${meta.canonical}>; rel="canonical"`);
        res.setHeader("Cache-Control", "public, max-age=300");
        res.status(200).type("html").send(html);
      } catch (error) {
        console.error("[seo] bot render failed:", error);
        next();
      }
    };

  app.get("/", botOnly((_req, meta) => renderHome(meta)));
  app.get("/faq", botOnly((_req, meta) => renderFaq(meta)));
  app.get("/resources", botOnly((_req, meta) => renderResourcesList(meta)));
  app.get(
    "/resources/:slug",
    botOnly(async (req, meta) => {
      const resource = await storage.getResourceBySlug(req.params.slug);
      if (!resource || !resource.isPublished) return null;
      return renderArticle(meta, resource);
    }),
  );
  app.get(
    "/lp/:slug",
    botOnly(async (req, meta) => {
      const page = await storage.getLandingPageBySlug(req.params.slug);
      if (!page || !page.isPublished) return null;
      return renderLandingPage(meta, page);
    }),
  );
}
