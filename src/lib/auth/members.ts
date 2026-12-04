/**
 * The people of the organization in scope: who a CRM record, a task or a
 * pipeline's default owner may name. Reads `members` joined to `users`, always
 * for `currentOrganizationId()` — outside a scope it throws (fails closed).
 */
import { and, asc, eq } from "drizzle-orm";
import { db } from "@/lib/db";
import { currentOrganizationId } from "@/lib/tenancy/scope";
import type { CrmMember } from "@/lib/crm/pipelineTypes";
import type { CrmTransaction } from "@/lib/crm/repository";
import { members, users } from "./schema";

type Executor = Pick<CrmTransaction, "select">;

/** Every member of the organization in scope, by name. */
export async function listOrgMembers(executor: Executor = db): Promise<CrmMember[]> {
  const rows = await executor
    .select({ userId: users.id, name: users.name, email: users.email, role: members.role })
    .from(members)
    .innerJoin(users, eq(users.id, members.userId))
    .where(eq(members.organizationId, currentOrganizationId()))
    .orderBy(asc(users.name), asc(users.email));
  return rows.map((row) => ({ userId: row.userId, name: row.name?.trim() || row.email, email: row.email, role: row.role }));
}

/** Whether this user is a member of the organization in scope. */
export async function isOrgMember(userId: string, executor: Executor = db): Promise<boolean> {
  const [row] = await executor
    .select({ id: members.id })
    .from(members)
    .where(and(eq(members.organizationId, currentOrganizationId()), eq(members.userId, userId)))
    .limit(1);
  return Boolean(row);
}

/** A member's display name (name, else email), or null when they are not in the organization. */
export async function orgMemberName(userId: string, executor: Executor = db): Promise<string | null> {
  const [row] = await executor
    .select({ name: users.name, email: users.email })
    .from(members)
    .innerJoin(users, eq(users.id, members.userId))
    .where(and(eq(members.organizationId, currentOrganizationId()), eq(members.userId, userId)))
    .limit(1);
  return row ? row.name?.trim() || row.email : null;
}
