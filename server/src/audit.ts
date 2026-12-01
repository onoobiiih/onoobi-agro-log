import { sql, type Db } from './db';

export async function audit(actor: string | null | undefined, action: string, entity: string, entityId: string | null,
                            before: unknown, after: unknown, ip?: string, note?: string, db: Db = sql) {
  await db`
    INSERT INTO audit_log (actor_user_id, action, entity, entity_id, before, after, ip, note)
    VALUES (${actor ?? null}, ${action}, ${entity}, ${entityId}, ${before ?? null}, ${after ?? null}, ${ip ?? null}, ${note ?? null})`;
}
