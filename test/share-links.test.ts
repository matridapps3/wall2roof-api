import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';

import { buildApp } from '../src/app.js';
import { openDb, type DbHandle } from '../src/db/client.js';
import { products } from '../src/db/schema.js';
import { setSetting } from '../src/lib/settings.js';
import { APP_STORE_URL, phoneOf } from '../src/routes/share.js';

const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1';
const ANDROID = 'Mozilla/5.0 (Linux; Android 14; SM-M145F) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36';
const DESKTOP = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const WHATSAPP = 'WhatsApp/2.24.25.78 A';
const APK = 'https://expo.dev/artifacts/eas/example.apk';

let h: DbHandle;
let app: FastifyInstance;

const open = (url: string, ua?: string) => app.inject({ method: 'GET', url, headers: ua ? { 'user-agent': ua } : {} });

beforeAll(async () => {
  h = await openDb({ memory: true });
  app = await buildApp(h.db);
  await h.db.insert(products).values([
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
  ]);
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
