import { D1DatabaseRepo } from './db';
import { Env } from './types';

export interface CleanupSummary {
  processed: number;
  deleted: number;
  failed: number;
}

/**
 * Permanently deletes audio files from R2 whose 72-hour retention window has expired,
 * and updates D1 metadata accordingly. Failed deletions increment retry counters and
 * log alerts so they are automatically retried on the next Cron Trigger run.
 */
export async function cleanupExpiredRecordings(env: Env): Promise<CleanupSummary> {
  const repo = new D1DatabaseRepo(env.DB);
  const nowIso = new Date().toISOString();
  const batchSize = 100;
  const maxBatches = 10;

  let processed = 0;
  let deleted = 0;
  let failed = 0;

  for (let batchIdx = 0; batchIdx < maxBatches; batchIdx++) {
    const expired = await repo.getExpiredGenerationsBatch(nowIso, batchSize);
    if (expired.length === 0) break;

    for (const record of expired) {
      processed++;
      const r2Key = record.r2_key || (record.user_id && record.filename ? `users/${record.user_id}/${record.filename}` : '');

      try {
        if (r2Key) {
          await env.R2_BUCKET.delete(r2Key);
        }
        await repo.markGenerationDeleted(record.id, new Date().toISOString());
        deleted++;
      } catch (err) {
        failed++;
        const errMsg = err instanceof Error ? err.message : String(err);
        console.error(`❌ Failed to delete expired R2 object (${r2Key || record.id}):`, errMsg);
        const attempts = await repo.markGenerationDeleteFailed(record.id, errMsg);
        if (attempts === 3) {
          await repo
            .pushAlert(
              'error',
              `تعذر حذف التسجيل المنتهي (${record.filename || record.id}) من R2 بعد 3 محاولات: ${errMsg.slice(0, 120)}`,
              record.user_id,
            )
            .catch(() => {});
        }
      }
    }

    if (expired.length < batchSize) break;
  }

  console.log(`🧹 [72h Cleanup] processed=${processed}, deleted=${deleted}, failed=${failed}`);
  return { processed, deleted, failed };
}
