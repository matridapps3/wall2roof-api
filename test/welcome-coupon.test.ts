import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';

import { buildApp } from '../src/app.js';
import { openDb, type DbHandle } from '../src/db/client.js';
import { coupons, products } from '../src/db/schema.js';
import { changeOrderStatus } from '../src/routes/orders.js';

// The welcome offer (a first-order coupon) is only listed for shoppers who haven't ordered yet.
let h: DbHandle;
let app: FastifyInstance;
let bulbId: number;

async function call(method: string, url: string, body?: unknown, auth?: string) {
  const res = await app.inject({ method: method as 'GET', url, payload: body as never, headers: auth ? { authorization: `Bearer ${auth}` } : {} });
  return { status: res.statusCode, body: res.body ? (res.json() as any) : null };
}

async function login(phone: string) {
  const req = await call('POST', '/v1/auth/otp/request', { phone });
  const token = (await call('POST', '/v1/auth/otp/verify', { phone, code: req.body.devCode })).body.accessToken as string;
  const a = await call('POST', '/v1/addresses', { label: 'home', name: 'Priya Sharma', phone, line1: '962, Sector 82', city: 'Mohali', state: 'Punjab', pincode: '140306' }, token);
  return { token, addressId: a.body.address.id as number };
}

async function placeOrder(c: { token: string; addressId: number }, key: string) {
  await call('PUT', '/v1/cart/items', { productId: bulbId, qty: 1 }, c.token);
  const o = await call('POST', '/v1/orders', { addressId: c.addressId, paymentMethod: 'cod', idempotencyKey: key }, c.token);
  expect(o.status).toBe(201);
  return o.body.number as string;
}

const listed = async (auth?: string) => (await call('POST', '/v1/coupons', { items: [] }, auth)).body.coupons.map((c: any) => c.code);

beforeAll(async () => {
  h = await openDb({ memory: true });
  app = await buildApp(h.db);
  const [p] = await h.db.insert(products).values({ sku: 'B1', slug: 'bulb', name: '9W LED Bulb', images: [], pricePaise: 60_000, mrpPaise: 70_000, stockQty: 50 }).returning();
  bulbId = p.id;
  await h.db.insert(coupons).values([
    { code: 'WELCOME10', title: '10% off your first order', type: 'percent', value: 10, maxDiscountPaise: 10_000, minOrderPaise: 49_900, firstOrderOnly: true },
    { code: 'BIG5', title: '5% off big orders', type: 'percent', value: 5, maxDiscountPaise: 25_000, minOrderPaise: 199_900 },
  ]);
});

afterAll(async () => {
  await app.close();
  await h.close();
});

describe('Welcome offer (first-order coupon)', () => {
  it('is listed for guests and for customers who haven’t ordered', async () => {
    expect(await listed()).toEqual(['WELCOME10', 'BIG5']);
    const fresh = await login('9876511111');
    expect(await listed(fresh.token)).toEqual(['WELCOME10', 'BIG5']);
  });

  it('disappears once the customer has ordered, even after they delete that order', async () => {
    const c = await login('9876522221');
    const number = await placeOrder(c, 'welcome-coupon-1');
    expect(await listed(c.token)).toEqual(['BIG5']);

    for (const s of ['confirmed', 'packed', 'out_for_delivery', 'delivered'] as const) await changeOrderStatus(h.db, number, s);
    expect((await call('DELETE', `/v1/orders/${number}`, undefined, c.token)).status).toBe(204);
    expect(await listed(c.token)).toEqual(['BIG5']);
    // and typing the code still can't use it
    const q = await call('POST', '/v1/cart/quote', { items: [{ productId: bulbId, qty: 1 }], couponCode: 'WELCOME10' }, c.token);
    expect(q.body.coupon).toMatchObject({ applied: false });
  });

  it('comes back when the only order was cancelled', async () => {
    const c = await login('9876533331');
    const number = await placeOrder(c, 'welcome-coupon-2');
    await changeOrderStatus(h.db, number, 'cancelled');
    expect(await listed(c.token)).toEqual(['WELCOME10', 'BIG5']);
  });
});
