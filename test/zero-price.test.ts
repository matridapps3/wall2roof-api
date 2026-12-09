import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { eq } from 'drizzle-orm';

import { buildApp } from '../src/app.js';
import { openDb, type DbHandle } from '../src/db/client.js';
import { products } from '../src/db/schema.js';

// A product switched on in Wall2Roof without a price (₹0) shows like Moglix's "Available on Request":
// listed and openable, but never sold for free.
let h: DbHandle;
let app: FastifyInstance;
let pricedId: number;
let freeId: number;
let customer: { token: string; addressId: number };

async function call(method: string, url: string, body?: unknown, auth?: string) {
  const res = await app.inject({ method: method as 'GET', url, payload: body as never, headers: auth ? { authorization: `Bearer ${auth}` } : {} });
  const json = (res.headers['content-type'] ?? '').toString().includes('json');
  return { status: res.statusCode, body: res.body && json ? (res.json() as any) : null, text: res.body };
}

beforeAll(async () => {
  h = await openDb({ memory: true });
  app = await buildApp(h.db);
  const [free, priced] = await h.db
    .insert(products)
    .values([
      // inserted first, so without "priced first" it would lead the lists
      { sku: '929003413606', slug: 'driver-no-price', name: 'Philips LED Strip Driver 300W', images: [], pricePaise: 0, mrpPaise: 0, stockQty: 10, isBestseller: true },
      { sku: '929003413601', slug: 'driver-priced', name: 'Philips LED Strip Driver 60W', images: [], pricePaise: 120_000, mrpPaise: 150_000, stockQty: 10, isBestseller: true },
    ])
    .returning();
  pricedId = priced.id;
  freeId = free.id;
  const req = await call('POST', '/v1/auth/otp/request', { phone: '9876522222' });
  const token = (await call('POST', '/v1/auth/otp/verify', { phone: '9876522222', code: req.body.devCode })).body.accessToken as string;
  const a = await call('POST', '/v1/addresses', { label: 'home', name: 'Priya Sharma', phone: '9876522222', line1: '962, Sector 82', city: 'Mohali', state: 'Punjab', pincode: '140306' }, token);
  customer = { token, addressId: a.body.address.id };
});

afterAll(async () => {
  await app.close();
  await h.close();
});

describe('Products at ₹0: "Available on Request"', () => {
  it('are found by search, marked priceOnRequest, after the products with a price', async () => {
    const bySku = await call('GET', '/v1/products?q=929003413606');
    expect(bySku.body.items).toHaveLength(1);
    expect(bySku.body.items[0]).toMatchObject({ sku: '929003413606', priceOnRequest: true, inStock: false });

    for (const sort of ['relevance', 'price_asc', 'price_desc', 'newest']) {
      const list = await call('GET', `/v1/products?q=philips&sort=${sort}`);
      expect(list.body.items.map((p: any) => p.sku)).toEqual(['929003413601', '929003413606']);
    }
    expect((await call('GET', '/v1/products?q=philips')).body.items[0].priceOnRequest).toBe(false);

    const suggest = await call('GET', '/v1/search/suggest?q=929003413606');
    expect(suggest.body.products.map((p: any) => p.priceOnRequest)).toEqual([true]);
  });

  it('are in no price range', async () => {
    const list = await call('GET', '/v1/products?q=philips');
    expect(list.body.facets.prices.reduce((n: number, b: any) => n + b.count, 0)).toBe(1);
    expect((await call('GET', '/v1/products?q=philips&price=u500')).body.items).toEqual([]);
    expect((await call('GET', '/v1/products?q=philips&maxPrice=200000')).body.items.map((p: any) => p.sku)).toEqual(['929003413601']);
  });

  it('open on their own page and share link, never as ₹0', async () => {
    const page = await call('GET', '/v1/products/driver-no-price');
    expect(page.status).toBe(200);
    expect(page.body).toMatchObject({ priceOnRequest: true, inStock: false });

    const shared = await call('GET', '/p/driver-no-price');
    expect(shared.status).toBe(200);
    expect(shared.text).toContain('Available on Request');
    expect(shared.text).not.toContain('₹0');
  });

  it('stay off Home’s bestsellers', async () => {
    const home = await call('GET', '/v1/home');
    expect(home.body.bestsellers.map((p: any) => p.sku)).toEqual(['929003413601']);
  });

  it('show as unavailable in the cart and block checkout', async () => {
    const q = await call('POST', '/v1/cart/quote', { items: [{ productId: freeId, qty: 1 }, { productId: pricedId, qty: 1 }] });
    expect(q.status).toBe(200);
    expect(q.body.lines.find((l: any) => l.productId === freeId).issue).toEqual({ code: 'unavailable' });
    expect(q.body.blocking).toBe(true);

    // a phone that still has it in the cart can't order it
    await call('PUT', '/v1/cart', { items: [{ productId: freeId, qty: 2 }] }, customer.token);
    const o = await call('POST', '/v1/orders', { addressId: customer.addressId, paymentMethod: 'cod', idempotencyKey: 'zero-price-1' }, customer.token);
    expect(o.status).toBe(409);
    expect(o.body.error.code).toBe('cart_changed');
  });

  it('sell normally as soon as they get a price', async () => {
    await h.db.update(products).set({ pricePaise: 450_000, mrpPaise: 500_000 }).where(eq(products.id, freeId));
    const page = await call('GET', '/v1/products/driver-no-price');
    expect(page.body).toMatchObject({ priceOnRequest: false, inStock: true, pricePaise: 450_000 });
  });
});
