export * from "./prospecting/schema";

// Canonical CRM workflow, classification, sequence, and conversation tables.
export * from "./crm/schema";

// Master Inbox and inbound-delivery diagnostics.
export * from "./inbox/schema";

// Outreach sending tables (mailboxes, campaigns, leads, emails, suppression list).
export * from "./outreach/schema";

// Enrichment grid tables (grid_tables, grid_columns, grid_rows, grid_jobs, ...).
export * from "./grid/schema";

// WhatsApp calls placed from the app and their recordings (call_sessions).
export * from "./calls/schema";

// WhatsApp messaging through Unipile: linked numbers, chats, messages.
export * from "./whatsapp/schema";

// Sending rules per organization and channel (src/lib/channels/rules.ts).
export * from "./channels/schema";

// The in-process scheduler's slot claims (src/lib/scheduler/), platform-wide.
export * from "./scheduler/schema";

// API keys for the public API (/api/v1/*, src/lib/publicApi/).
export * from "./publicApi/schema";

// Meetings & calls: each person's Google Calendar / Fathom connection, calendar
// events and recorded calls (src/lib/meetings/).
export * from "./meetings/schema";

// Better Auth: users, sessions, accounts, verifications, organizations,
// members, invitations, teams, team_members.
export * from "./auth/schema";

// The lead database (people, companies, entity_columns, import_runs).
//
// These tables are deliberately NOT in OWNED_TABLES: people/companies gain
// columns at runtime, so the definitions here are structurally incomplete by
// design and drizzle-kit must never diff them. See src/lib/leads/schema.ts.
export * from "./leads/schema";
