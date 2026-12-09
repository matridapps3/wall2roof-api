import { and, asc, eq, gt, sql, type SQL } from 'drizzle-orm';

import { products } from '../db/schema.js';

/**
 * A product customers can buy: switched on AND with a price. A product at ₹0 (Wall2Roof sent it without
 * a price and it was switched on anyway) is still shown, like Moglix, as "Available on Request"
 * (`priceOnRequest`), but it's never added to an order: it can't be sold for free.
 */
export function isOnSale(p: { isActive: boolean; pricePaise: number }): boolean {
  return p.isActive && p.pricePaise > 0;
}

/** Shown but with no price yet: the app says "Available on Request" instead of ₹0. */
export function isPriceOnRequest(p: { isActive: boolean; pricePaise: number }): boolean {
  return p.isActive && p.pricePaise <= 0;
}

/** The SQL form of isOnSale, for lists of things to buy (Home's bestsellers, "Buy again", a shared cart). */
export function onSale(): SQL {
  return and(eq(products.isActive, true), gt(products.pricePaise, 0))!;
}

/** Sorts products with a price first, so "Available on Request" ones come after them. */
export function pricedFirst() {
  return asc(sql`${products.pricePaise} <= 0`);
}

/** Has a price: price filters ("Under ₹99", min/max) never match a product on request. */
export function hasPrice(): SQL {
  return gt(products.pricePaise, 0);
}
