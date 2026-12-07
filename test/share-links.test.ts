import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';

import { buildApp } from '../src/app.js';
import { openDb, type DbHandle } from '../src/db/client.js';
import { products } from '../src/db/schema.js';
import { setSetting } from '../src/lib/settings.js';
import { APP_STORE_URL, parseCartCode, phoneOf } from '../src/routes/share.js';

const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1';
const ANDROID = 'Mozilla/5.0 (Linux; Android 14; SM-M145F) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36';
const DESKTOP = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const WHATSAPP = 'WhatsApp/2.24.25.78 A';
const APK = 'https://expo.dev/artifacts/eas/example.apk';

let h: DbHandle;
let app: FastifyInstance;
let ids: number[];

/** The code the app writes for a cart (mobile/src/lib/cartLink.ts). */
const codeOf = (lines: [number, number][]) => lines.map(([id, qty]) => `${id.toString(36)}.${qty.toString(36)}`).join('-');

const open = (url: string, ua?: string) => app.inject({ method: 'GET', url, headers: ua ? { 'user-agent': ua } : {} });

beforeAll(async () => {
  h = await openDb({ memory: true });
  app = await buildApp(h.db);
  ids = await h.db.insert(products).values([
    {
      sku: 'P1',
      slug: 'lustre-pendant',
      name: 'Lustre <Pendant> Light',
      images: ['https://example.com/img/0123456789abcdef0123456789abcdef.webp'],
      pricePaise: 376_800,
      mrpPaise: 452_000,
      stockQty: 5,
    },
    { sku: 'P2', slug: 'hidden-lamp', name: 'Hidden Lamp', images: [], pricePaise: 10_000, mrpPaise: 10_000, stockQty: 5, isActive: false },
    { sku: 'P3', slug: 'string-light', name: 'Starlit String Light', images: [], pricePaise: 29_900, mrpPaise: 29_900, stockQty: 0 },
  ]).returning({ id: products.id }).then((r) => r.map((x) => x.id));
});

afterAll(async () => {
  await app.close();
  await h.close();
});

describe('phoneOf', () => {
  it('tells iPhones, Android phones and the rest apart', () => {
    expect(phoneOf(IPHONE)).toBe('ios');
    expect(phoneOf(ANDROID)).toBe('android');
    expect(phoneOf(DESKTOP)).toBe('other');
    expect(phoneOf(WHATSAPP)).toBe('other');
    expect(phoneOf(undefined)).toBe('other');
  });
});

describe('/app link', () => {
  it('sends an iPhone to the App Store', async () => {
    const res = await open('/app', IPHONE);
    expect(res.statusCode).toBe(302);
    expect(res.headers.location).toBe(APP_STORE_URL);
  });

  it('shows a page to an Android phone while no APK link is set', async () => {
    const res = await open('/app', ANDROID);
    expect(res.statusCode).toBe(200);
    expect(res.body).toContain('Get the ElectroDash app');
    expect(res.body).not.toContain('Download the app for Android');
  });

  it('sends an Android phone to the newest APK once it is set, and shows both on a computer', async () => {
    await setSetting(h.db, 'latestAppUrl', APK);
    const android = await open('/app', ANDROID);
    expect(android.statusCode).toBe(302);
    expect(android.headers.location).toBe(APK);

    const desktop = await open('/app', DESKTOP);
    expect(desktop.statusCode).toBe(200);
    expect(desktop.body).toContain(APP_STORE_URL);
    expect(desktop.body).toContain(APK);
    // the link preview chat apps read: title, line and the app icon (a small square card)
    const preview = await open('/app', WHATSAPP);
    expect(preview.body).toContain('<meta property="og:title" content="ElectroDash: electrical essentials delivered to your door">');
    expect(preview.body).toMatch(/<meta property="og:image" content="http[^"]*\/app-icon\.jpg">/);
    const icon = await open('/app-icon.jpg');
    expect(icon.statusCode).toBe(200);
    expect(icon.headers['content-type']).toBe('image/jpeg');
  });

  it('ignores an APK link that is not https', async () => {
    await setSetting(h.db, 'latestAppUrl', 'http://example.com/old.apk');
    const res = await open('/app', ANDROID);
    expect(res.statusCode).toBe(200);
    await setSetting(h.db, 'latestAppUrl', APK);
  });
});

describe('/p/<slug> product link', () => {
  it('shows the product with its price and a link preview', async () => {
    const res = await open('/p/lustre-pendant', WHATSAPP);
    expect(res.statusCode).toBe(200);
    expect(res.body).toContain('Lustre &lt;Pendant&gt; Light');
    expect(res.body).not.toContain('<Pendant>');
    expect(res.body).toContain('₹3,768');
    expect(res.body).toContain('17% off');
    expect(res.body).toContain('<meta property="og:title" content="Lustre &lt;Pendant&gt; Light">');
    // the server's own photo: the big wide card in the chat preview, WebP on the page
    expect(res.body).toContain('<meta property="og:image" content="https://example.com/img/0123456789abcdef0123456789abcdef.webp?card=1">');
    expect(res.body).toContain('<meta property="og:image:width" content="1200">');
    expect(res.body).toContain('<meta name="twitter:card" content="summary_large_image">');
    expect(res.body).toContain('<img src="https://example.com/img/0123456789abcdef0123456789abcdef.webp?w=640"');
    expect(res.headers.vary).toBe('User-Agent');
  });

  it('opens the product in the app on Android, falling back to the download', async () => {
    const res = await open('/p/lustre-pendant', ANDROID);
    expect(res.body).toContain('intent://product/lustre-pendant#Intent;scheme=electrodash;package=in.electrodash.app;S.browser_fallback_url=');
    expect(res.body).toContain(encodeURIComponent('/app'));
    expect(res.body).toContain(APK);
  });

  it('opens the product in the app on an iPhone', async () => {
    const res = await open('/p/lustre-pendant', IPHONE);
    expect(res.body).toContain('href="electrodash://product/lustre-pendant"');
    expect(res.body).toContain(APP_STORE_URL);
  });

  it('has no "open in the app" button on a computer', async () => {
    const res = await open('/p/lustre-pendant', DESKTOP);
    expect(res.body).not.toContain('Open in ElectroDash app');
    expect(res.body).toContain(APP_STORE_URL);
  });

  it('says a hidden or unknown product is not available', async () => {
    for (const slug of ['hidden-lamp', 'no-such-thing']) {
      const res = await open(`/p/${slug}`, ANDROID);
      expect(res.statusCode).toBe(404);
      expect(res.body).toContain('isn’t available any more');
      expect(res.body).toContain(APK);
    }
  });
});

describe('/c/<code> shared cart link', () => {
  it('reads the code the app writes, and nothing else', () => {
    expect(parseCartCode('cc.1-c.2')).toEqual([
      { productId: 444, qty: 1 },
      { productId: 12, qty: 2 },
    ]);
    expect(parseCartCode('5.2r')).toEqual([{ productId: 5, qty: 99 }]);
    for (const bad of ['', 'abc', '5', '5.1-', '0.1', '5.0', '../x', '5.1_6.2']) expect(parseCartCode(bad)).toEqual([]);
  });

  it('previews "N items in cart" with the names, like Blinkit, and lists them at today\'s prices', async () => {
    const [lustre, hidden, lights] = ids;
    const res = await open(`/c/${codeOf([[lustre, 1], [lights, 2], [hidden, 1]])}`, WHATSAPP);
    expect(res.statusCode).toBe(200);
    // the hidden product is left out: 1 + 2 items
    expect(res.body).toContain('<meta property="og:title" content="3 items in cart">');
    expect(res.body).toContain('<meta property="og:description" content="Lustre &lt;Pendant&gt; Light, Starlit String Light">');
    expect(res.body).not.toContain('Hidden Lamp');
    expect(res.body).toContain('(out of stock)');
    expect(res.body).toContain('₹4,366'); // 3,768 + 2 × 299
  });

  it('opens the cart in the app on Android and iPhone', async () => {
    const code = codeOf([[ids[0], 2]]);
    const android = await open(`/c/${code}`, ANDROID);
    expect(android.body).toContain(`intent://shared-cart/${code}#Intent;scheme=electrodash;package=in.electrodash.app;`);
    const iphone = await open(`/c/${code}`, IPHONE);
    expect(iphone.body).toContain(`href="electrodash://shared-cart/${code}"`);
    expect(iphone.body).toContain('2 items in cart');
    const desktop = await open(`/c/${code}`, DESKTOP);
    expect(desktop.body).not.toContain('Open cart in ElectroDash app');
  });

  it('says so when nothing in the link can be bought', async () => {
    for (const code of [codeOf([[ids[1], 1]]), codeOf([[99_999, 1]]), 'not-a-code']) {
      const res = await open(`/c/${code}`, ANDROID);
      expect(res.statusCode).toBe(404);
      expect(res.body).toContain('aren’t available any more');
    }
  });
});
