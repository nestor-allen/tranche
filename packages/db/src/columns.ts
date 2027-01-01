import { type Decimal, type Money, money, rate } from '@tranche/engine';
import { customType, timestamp } from 'drizzle-orm/pg-core';

/** NUMERIC(19,4) restricted to whole cents by the `money_cad` domain. Never becomes a JS number. */
export const moneyCad = customType<{ data: Money; driverData: string }>({
  dataType: () => 'money_cad',
  toDriver: (value) => value.toFixed(2),
  fromDriver: (value) => money(value),
});

/** Fractions such as 0.020000 (2%). */
export const rateColumn = customType<{ data: Decimal; driverData: string }>({
  dataType: () => 'numeric(9, 6)',
  toDriver: (value) => {
    // Postgres would round silently, and the engine would then disagree with the database.
    if (value.decimalPlaces() > 6) throw new RangeError(`Rate has more than 6 decimal places: ${value}`);
    return value.toFixed(6);
  },
  fromDriver: (value) => rate(value),
});

export const timestamptz = (name: string) => timestamp(name, { withTimezone: true });
export const createdAt = () => timestamptz('created_at').notNull().defaultNow();
