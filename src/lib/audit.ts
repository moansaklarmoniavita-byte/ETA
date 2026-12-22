import { query } from "./db";

export async function writeAuditLog(params: {
  actorType: "user" | "agent" | "system";
  actorId?: string | null;
  actorLabel: string;
  action: string;
  entityType?: string;
  entityId?: string;
  details?: Record<string, unknown>;
}) {
  try {
    await query(
      `INSERT INTO audit_logs (actor_type, actor_id, actor_label, action, entity_type, entity_id, details)
       VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb)`,
      [
        params.actorType,
        params.actorId ?? null,
        params.actorLabel,
        params.action,
        params.entityType ?? null,
        params.entityId ?? null,
        JSON.stringify(params.details ?? {}),
      ]
    );
  } catch (err) {
    console.error("Failed to write audit log:", err);
  }
}
