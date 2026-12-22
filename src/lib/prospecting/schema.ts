import { index, jsonb, pgTable, text, timestamp, uuid } from "drizzle-orm/pg-core";
import { organizations } from "@/lib/auth/schema";
import type { Filters, Kind } from "./types";

export const prospectSearches = pgTable("prospect_searches", {
  id: uuid("id").defaultRandom().primaryKey(),
  organizationId: uuid("organization_id").notNull().references(() => organizations.id),
  name: text("name").notNull(),
  kind: text("kind").$type<Kind>().notNull(),
  filters: jsonb("filters").$type<Filters>().notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
}, (t) => [index("prospect_searches_organization_idx").on(t.organizationId)]);
