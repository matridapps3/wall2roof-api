import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';

import { buildApp } from '../src/app.js';
import { openDb, type DbHandle } from '../src/db/client.js';
import { products } from '../src/db/schema.js';

// A product switched on in Wall2Roof without a price (₹0) must never be listed or sold for free.
let h: DbHandle;
let app: FastifyInstance;
let pricedId: number;
let freeId: number;
let customer: { token: string; addressId: number };

async function call(method: string, url: string, body?: unknown, auth?: string) {
  const res = await app.inject({ method: method as 'GET', url, payload: body as never, headers: auth ? { authorization: `Bearer ${auth}` } : {} });
  return { status: res.statusCode, body: res.body ? (res.json() as any) : null };
}

beforeAll(async () => {
  h = await openDb({ memory: true });
  app = await buildApp(h.db);
  const [priced, free] = await h.db
    .insert(products)
    .values([
      { sku: '929003413601', slug: 'driver-priced', name: 'Philips LED Strip Driver 60W', images: [], pricePaise: 120_000, mrpPaise: 150_000, stockQty: 10 },
      { sku: '929003413606', slug: 'driver-no-price', name: 'Philips LED Strip Driver 300W', images: [], pricePaise: 0, mrpPaise: 0, stockQty: 10 },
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

describe('Products at ₹0', () => {
  it('are left out of search, lists and suggestions', async () => {
    const bySku = await call('GET', '/v1/products?q=929003413606');
    expect(bySku.body.items).toEqual([]);
    expect(bySku.body.total).toBe(0);

    const all = await call('GET', '/v1/products?q=philips');
    expect(all.body.items.map((p: any) => p.sku)).toEqual(['929003413601']);

    const suggest = await call('GET', '/v1/search/suggest?q=philips');
    expect(suggest.body.products.map((p: any) => p.sku)).toEqual(['929003413601']);
  });

  it('can’t be opened', async () => {
    expect((await call('GET', '/v1/products/driver-no-price')).status).toBe(404);
    expect((await call('GET', '/v1/products/driver-priced')).status).toBe(200);
  });

  it('show as unavailable in the cart and block checkout', async () => {
    const q = await call('POST', '/v1/cart/quote', { items: [{ productId: freeId, qty: 1 }, { productId: pricedId, qty: 1 }] });
    expect(q.status).toBe(200);
    const free = q.body.lines.find((l: any) => l.productId === freeId);
    expect(free.issue).toEqual({ code: 'unavailable' });
    expect(q.body.blocking).toBe(true);
    expect(q.body.products[freeId].inStock).toBe(false);

    // a phone that still has it in the cart can't order it
    await call('PUT', '/v1/cart', { items: [{ productId: freeId, qty: 2 }] }, customer.token);
    const o = await call('POST', '/v1/orders', { addressId: customer.addressId, paymentMethod: 'cod', idempotencyKey: 'zero-price-1' }, customer.token);
    expect(o.status).toBe(409);
    expect(o.body.error?.code ?? o.body.code).toBe('cart_changed');
  });

  it('come back as soon as they get a price', async () => {
    const { eq } = await import('drizzle-orm');
    await h.db.update(products).set({ pricePaise: 450_000, mrpPaise: 500_000 }).where(eq(products.id, freeId));
    expect((await call('GET', '/v1/products?q=929003413606')).body.items.map((p: any) => p.sku)).toEqual(['929003413606']);
    expect((await call('GET', '/v1/products/driver-no-price')).status).toBe(200);
  });
});
