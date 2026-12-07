import { readFileSync } from 'node:fs';

import { and, eq } from 'drizzle-orm';
import type { FastifyInstance, FastifyRequest } from 'fastify';

import { config } from '../config.js';
import type { Db } from '../db/client.js';
import { brands, products } from '../db/schema.js';
import { esc } from '../lib/html.js';
import { rupees } from '../lib/pricing.js';
import { getSettings } from '../lib/settings.js';
import { page } from './pages.js';

/**
 * The links the app shares:
 * - /app: "get the app". An iPhone goes to the App Store, an Android phone to the newest APK
 *   (settings.latestAppUrl), and anything else gets a page with both.
 * - /p/<slug>: one product. It shows the photo, name and price (also as the link preview in
 *   WhatsApp and other chats), with "Open in the app" (electrodash://product/<slug>) and "Get the app".
 */

/** The iPhone app on the App Store (India). */
export const APP_STORE_URL = 'https://apps.apple.com/in/app/id6827966340';
/** The app's own link scheme (app.json "scheme") and its Android package. */
const SCHEME = 'electrodash';
const ANDROID_PACKAGE = 'in.electrodash.app';

type Phone = 'ios' | 'android' | 'other';

/** Which kind of phone opened the link, from its browser's User-Agent. */
export function phoneOf(userAgent: string | undefined): Phone {
  const ua = userAgent ?? '';
  if (/iPhone|iPad|iPod/i.test(ua)) return 'ios';
  if (/Android/i.test(ua)) return 'android';
  return 'other';
}

/** Only a well-formed https:// address is used as a link (settings are typed in by hand). */
function httpsUrl(raw: string | null | undefined): string | null {
  if (!raw) return null;
  try {
    const u = new URL(raw.trim());
    return u.protocol === 'https:' ? u.toString() : null;
  } catch {
    return null;
  }
}

/** This server's public address, for absolute links in previews. */
function baseUrl(req: FastifyRequest): string {
  return config.publicUrl ?? `${req.protocol}://${req.host}`;
}

const OWN_IMAGE = /\/img\/[a-f0-9]{32}\.(jpg|png|webp|gif|avif)$/;
/** A photo kept on this server, at a size for the page (WebP). */
const pageImage = (url: string) => (OWN_IMAGE.test(url) ? `${url}?w=640` : url);

/** The app icon the /app link preview shows (a small square card, like Blinkit's app link). */
const APP_ICON = readFileSync(new URL('../../assets/app-icon.jpg', import.meta.url));

const CSS = `
  .product { text-align: center; }
  .product img { width: 100%; max-width: 320px; aspect-ratio: 1; object-fit: contain; background: #fff; border-radius: 14px; border: 1px solid var(--line); }
  .brand { color: var(--muted); font-size: 14px; margin: 12px 0 0; }
  .price { font-size: 26px; font-weight: 800; margin: 6px 0 0; }
  .mrp { color: var(--muted); text-decoration: line-through; font-size: 16px; font-weight: 400; margin-left: 8px; }
  .off { color: #12805C; font-size: 15px; font-weight: 700; margin-left: 8px; }
  .buttons { display: flex; flex-direction: column; gap: 10px; max-width: 360px; margin: 20px auto 0; }
  .btn { display: block; padding: 14px 16px; border-radius: 12px; font-weight: 700; text-align: center; text-decoration: none; }
  .btn.main { background: var(--primary); color: #fff; }
  .btn.line { border: 1.5px solid var(--primary); color: var(--primary); }
  .center { text-align: center; }
`;

/**
 * Link-preview tags (WhatsApp, Telegram, Facebook, X). A wide image (1200×630, with its size given)
 * is shown big above the title; a square one as a small picture beside it.
 */
function previewTags(t: { title: string; description: string; url: string; image?: { url: string; width?: number; height?: number } | null }) {
  const pairs: [string, string][] = [
    ['og:site_name', 'ElectroDash'],
    ['og:type', 'website'],
    ['og:title', t.title],
    ['og:description', t.description],
    ['og:url', t.url],
  ];
  if (t.image) {
    pairs.push(['og:image', t.image.url]);
    if (t.image.width && t.image.height) pairs.push(['og:image:width', String(t.image.width)], ['og:image:height', String(t.image.height)]);
  }
  const tags = pairs.map(([k, v]) => `<meta property="${k}" content="${esc(v)}">`);
  const wide = !!t.image?.width && !!t.image.height && t.image.width > t.image.height;
  tags.push(`<meta name="twitter:card" content="${wide ? 'summary_large_image' : 'summary'}">`, `<meta name="description" content="${esc(t.description)}">`);
  return tags.join('\n');
}

/** "Get the app": the store for this phone, or both on a computer. */
function getAppButtons(phone: Phone, androidUrl: string | null, style: 'main' | 'line') {
  const ios = `<a class="btn ${style}" href="${esc(APP_STORE_URL)}">Get the app on the App Store (iPhone)</a>`;
  const android = androidUrl ? `<a class="btn ${style}" href="${esc(androidUrl)}">Download the app for Android</a>` : '';
  if (phone === 'ios') return `<a class="btn ${style}" href="${esc(APP_STORE_URL)}">Get the ElectroDash app</a>`;
  if (phone === 'android') return androidUrl ? `<a class="btn ${style}" href="${esc(androidUrl)}">Get the ElectroDash app</a>` : '';
  return ios + android;
}

/** Opens the product in the app; on Android, a phone without the app goes to /app instead. */
function openInAppHref(phone: Phone, slug: string, base: string) {
  const path = `product/${encodeURIComponent(slug)}`;
  if (phone === 'android') {
    return `intent://${path}#Intent;scheme=${SCHEME};package=${ANDROID_PACKAGE};S.browser_fallback_url=${encodeURIComponent(`${base}/app`)};end`;
  }
  return `${SCHEME}://${path}`;
}

export async function shareRoutes(app: FastifyInstance, { db }: { db: Db }) {
  app.get('/app-icon.jpg', async (_req, reply) => reply.header('cache-control', 'public, max-age=86400').type('image/jpeg').send(APP_ICON));

  app.get('/app', async (req, reply) => {
    const s = await getSettings(db);
    const androidUrl = httpsUrl(s.latestAppUrl);
    const phone = phoneOf(req.headers['user-agent']);
    reply.header('cache-control', 'no-store');
    if (phone === 'ios') return reply.redirect(APP_STORE_URL, 302);
    if (phone === 'android' && androidUrl) return reply.redirect(androidUrl, 302);

    const base = baseUrl(req);
    const head = previewTags({
      title: 'ElectroDash: electrical essentials delivered to your door',
      description: 'Shop bulbs, wires, switches, MCBs and lights from brands you trust.',
      url: `${base}/app`,
      image: { url: `${base}/app-icon.jpg`, width: 512, height: 512 },
    });
    const body = `
<h1>Get the ElectroDash app</h1>
<p>Bulbs, wires, switches, MCBs and lights from brands you trust, delivered to your door.</p>
<div class="buttons">${getAppButtons('other', androidUrl, 'main')}</div>
<p class="muted center">Open this link on your phone to go straight to the right download.</p>`;
    return reply.type('text/html; charset=utf-8').send(page('Get the app', body, { css: CSS, head }));
  });

  app.get('/p/:slug', async (req, reply) => {
    const { slug } = req.params as { slug: string };
    const s = await getSettings(db);
    const androidUrl = httpsUrl(s.latestAppUrl);
    const phone = phoneOf(req.headers['user-agent']);
    const base = baseUrl(req);
    reply.type('text/html; charset=utf-8');

    const [row] =
      slug.length <= 200
        ? await db
            .select({ p: products, brandName: brands.name })
            .from(products)
            .leftJoin(brands, eq(brands.id, products.brandId))
            .where(and(eq(products.slug, slug), eq(products.isActive, true)))
        : [];
    if (!row) {
      reply.header('cache-control', 'no-store');
      const body = `
<h1>This product isn’t available any more</h1>
<p>Open the ElectroDash app to see what’s in stock today.</p>
<div class="buttons">${getAppButtons(phone, androidUrl, 'main')}</div>`;
      return reply.code(404).send(page('Product not available', body, { css: CSS, private: true }));
    }

    const p = row.p;
    const image = httpsUrl(p.images[0]);
    const off = p.mrpPaise > p.pricePaise ? Math.round(((p.mrpPaise - p.pricePaise) / p.mrpPaise) * 100) : 0;
    const priceLine = `${rupees(p.pricePaise)}${off ? ` (MRP ${rupees(p.mrpPaise)}, ${off}% off)` : ''}`;
    const head = previewTags({
      title: p.name,
      description: `${priceLine} · ElectroDash: electrical essentials delivered to your door.`,
      url: `${base}/p/${encodeURIComponent(p.slug)}`,
      // our own photo: the big white 1200×630 card; a photo from elsewhere: as it is, size unknown
      image: image ? (OWN_IMAGE.test(image) ? { url: `${image}?card=1`, width: 1200, height: 630 } : { url: image }) : null,
    });
    const openInApp = phone === 'other' ? '' : `<a class="btn main" href="${esc(openInAppHref(phone, p.slug, base))}">Open in ElectroDash app</a>`;
    const body = `
<div class="product">
${image ? `<img src="${esc(pageImage(image))}" alt="">` : ''}
${row.brandName ? `<p class="brand">${esc(row.brandName)}</p>` : ''}
<h1>${esc(p.name)}</h1>
<p class="price">${esc(rupees(p.pricePaise))}${off ? `<span class="mrp">${esc(rupees(p.mrpPaise))}</span><span class="off">${off}% off</span>` : ''}</p>
${p.stockQty > 0 ? '' : '<p class="muted">Out of stock right now</p>'}
</div>
<div class="buttons">${openInApp}${getAppButtons(phone, androidUrl, openInApp ? 'line' : 'main')}</div>
<p class="muted center">${phone === 'other' ? 'Open this link on your phone to see it in the ElectroDash app.' : 'No app yet? Get it above, then open this link again.'}</p>`;
    // the buttons depend on the phone, so a cache keeps one copy per kind of browser
    reply.header('cache-control', 'public, max-age=300').header('vary', 'User-Agent');
    return reply.send(page(p.name, body, { css: CSS, head }));
  });
}
