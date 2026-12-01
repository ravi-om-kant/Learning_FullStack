import { timestamp } from 'drizzle-orm/pg-core';

/** Timestamp with time zone. PostgreSQL stores it in UTC, so servers in different zones agree. */
export const tstz = (name: string) => timestamp(name, { withTimezone: true });

/** created_at: set once by the database when the row is inserted. */
export const createdAt = (name = 'created_at') => tstz(name).notNull().defaultNow();

/** updated_at: refreshed by Drizzle on every update made through the query builder. */
export const updatedAt = (name = 'updated_at') => tstz(name).notNull().defaultNow().$onUpdate(() => new Date());
