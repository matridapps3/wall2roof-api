import { and, eq, gt, type SQL } from 'drizzle-orm';

import { products } from '../db/schema.js';

/**
 * A product customers can see and buy: switched on AND with a price. A product at ₹0 (Wall2Roof sent it
 * without a price and it was switched on anyway) counts as unavailable everywhere: it's never listed,
 * searched, opened or ordered for free.
 */
export function isOnSale(p: { isActive: boolean; pricePaise: number }): boolean {
  return p.isActive && p.pricePaise > 0;
}

/** The SQL form of isOnSale, for product queries. */
export function onSale(): SQL {
  return and(eq(products.isActive, true), gt(products.pricePaise, 0))!;
}
