import crypto from "node:crypto";
import type { CameoDatabase } from "../db/database.js";
import type { RecommendationEvent, RecommendationEventType } from "../types/index.js";

/**
 * Genuine backend event logger with real measured durations for CAMEO Intelligence.
 */
export class RecommendationEventBus {
  constructor(private readonly database: CameoDatabase) {}

  record(
    userId: string,
    eventType: RecommendationEventType,
    durationMs: number,
    payload: Record<string, unknown> = {}
  ): RecommendationEvent {
    const event: RecommendationEvent = {
      id: `evt_${crypto.randomUUID().slice(0, 12)}`,
      userId,
      eventType,
      durationMs: Number(durationMs.toFixed(3)),
      payload,
      createdAt: new Date().toISOString(),
    };

    this.database.db
      .prepare(
        `INSERT INTO recommendation_events (id, user_id, event_type, duration_ms, payload_json, created_at)
         VALUES (?, ?, ?, ?, ?, ?)`
      )
      .run(
        event.id,
        event.userId,
        event.eventType,
        event.durationMs,
        JSON.stringify(event.payload),
        event.createdAt
      );

    return event;
  }

  getRecentEvents(userId: string, limit: number = 40): RecommendationEvent[] {
    const rows = this.database.db
      .prepare(
        `SELECT * FROM recommendation_events
         WHERE user_id = ?
         ORDER BY rowid DESC
         LIMIT ?`
      )
      .all(userId, limit) as Record<string, unknown>[];

    return rows.map((row) => ({
      id: String(row.id),
      userId: String(row.user_id),
      eventType: row.event_type as RecommendationEventType,
      durationMs: Number(row.duration_ms),
      payload: JSON.parse(String(row.payload_json ?? "{}")),
      createdAt: String(row.created_at),
    }));
  }
}
