import type { Pool, PoolClient } from 'pg';
import type { AuditAction } from '@superpay/shared';

export interface AuditEntryInput {
  actor_user_id: string | null;
  actor_role: 'USER' | 'MERCHANT' | 'ADMIN' | 'SYSTEM' | 'WORKER' | 'ANONYMOUS';
  action: AuditAction;
  target_type?: string | null;
  target_id?: string | null;
  metadata?: Record<string, unknown>;
  ip?: string | null;
  request_id?: string | null;
}

export async function writeAuditLog(
  executor: Pool | PoolClient,
  entry: AuditEntryInput,
): Promise<void> {
  await executor.query(
    `INSERT INTO audit_log
      (actor_user_id, actor_role, action, target_type, target_id, metadata, ip, request_id)
     VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7, $8)`,
    [
      entry.actor_user_id,
      entry.actor_role,
      entry.action,
      entry.target_type ?? null,
      entry.target_id ?? null,
      JSON.stringify(entry.metadata ?? {}),
      entry.ip ?? null,
      entry.request_id ?? null,
    ],
  );
}
