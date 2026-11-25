import type { db } from "@/db";

export type ResourceContext = Readonly<{ workspaceId: string; userId: string }>;
export type Transaction = Parameters<Parameters<typeof db.transaction>[0]>[0];
export type Database = typeof db | Transaction;
