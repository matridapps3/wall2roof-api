import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { eq } from 'drizzle-orm';

import { buildApp } from '../src/app.js';
import { openDb, type DbHandle } from '../src/db/client.js';
import { orders, products } from '../src/db/schema.js';
import { changeOrderStatus } from '../src/routes/orders.js';

let h: DbHandle;
let app: FastifyInstance;
let bulbId: number;
let customer: { token: string; addressId: number };
let other: string;

async function call(method: string, url: string, body?: unknown, auth?: string) {
  const res = await app.inject({ method: method as 'GET', url, payload: body as never, headers: auth ? { authorization: `Bearer ${auth}` } : {} });
  return { status: res.statusCode, body: res.body ? (res.json() as any) : null };
}

async function login(phone: string) {
  const req = await call('POST', '/v1/auth/otp/request', { phone });
  const ver = await call('POST', '/v1/auth/otp/verify', { phone, code: req.body.devCode });
  return ver.body.accessToken as string;
}

async function placeOrder(key: string) {
  await call('PUT', '/v1/cart/items', { productId: bulbId, qty: 1 }, customer.token);
  const o = await call('POST', '/v1/orders', { addressId: customer.addressId, paymentMethod: 'cod', idempotencyKey: key }, customer.token);
  expect(o.status).toBe(201);
  return o.body.number as string;
}

async function deliver(number: string) {
  for (const s of ['confirmed', 'packed', 'out_for_delivery', 'delivered'] as const) await changeOrderStatus(h.db, number, s);
}

beforeAll(async () => {
  h = await openDb({ memory: true });
  app = await buildApp(h.db);
  const [p] = await h.db.insert(products).values({ sku: 'B1', slug: 'bulb', name: '9W LED Bulb', images: [], pricePaise: 50_000, mrpPaise: 60_000, stockQty: 50 }).returning();
  bulbId = p.id;
  const token = await login('9876533333');
  const a = await call('POST', '/v1/addresses', { label: 'home', name: 'Priya Sharma', phone: '9876533333', line1: '962, Sector 82', city: 'Mohali', state: 'Punjab', pincode: '140306' }, token);
  customer = { token, addressId: a.body.address.id };
  other = await login('9876544444');
});

afterAll(async () => {
  await app.close();
  await h.close();
});

describe('Delete order (hide it from the customer)', () => {
  it('takes a delivered order off the customer’s list and page, and keeps it for the shop', async () => {
    const number = await placeOrder('delete-order-1');
    await deliver(number);
    expect((await call('GET', '/v1/orders', undefined, customer.token)).body.orders.map((o: any) => o.number)).toContain(number);

    // someone else can't delete it
    expect((await call('DELETE', `/v1/orders/${number}`, undefined, other)).status).toBe(404);

    const del = await call('DELETE', `/v1/orders/${number}`, undefined, customer.token);
    expect(del.status).toBe(204);
    expect((await call('GET', '/v1/orders', undefined, customer.token)).body.orders.map((o: any) => o.number)).not.toContain(number);
    expect((await call('GET', `/v1/orders/${number}`, undefined, customer.token)).status).toBe(404);
    // again: already gone
    expect((await call('DELETE', `/v1/orders/${number}`, undefined, customer.token)).status).toBe(404);

    // the shop still has it, unchanged
    const [row] = await h.db.select().from(orders).where(eq(orders.number, number));
    expect(row.status).toBe('delivered');
    expect(row.hiddenByCustomerAt).toBeInstanceOf(Date);
  });

  it('deletes a cancelled order, but not one that is still on its way', async () => {
    const live = await placeOrder('delete-order-2');
    const refused = await call('DELETE', `/v1/orders/${live}`, undefined, customer.token);
    expect(refused.status).toBe(409);
    expect(refused.body.error.code).toBe('not_deletable');

    expect((await call('POST', `/v1/orders/${live}/cancel`, { reason: 'Changed my mind' }, customer.token)).status).toBe(200);
    expect((await call('DELETE', `/v1/orders/${live}`, undefined, customer.token)).status).toBe(204);
  });

  it('needs a login', async () => {
    expect((await call('DELETE', '/v1/orders/ED-1')).status).toBe(401);
  });
});
