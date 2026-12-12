import {
  AlertEntry,
  AuditLogEntry,
  DailyVisitBucket,
  GenerationRecord,
  SubscriptionState,
  UserAccessEvaluation,
  UserRecord,
} from './types';

export const DEFAULT_RETENTION_HOURS = 72;

export function addMonthsToDate(from: Date, months: number): Date {
  const result = new Date(from.getTime());
  const wholeMonths = Math.floor(months);
  const fractionalDays = Math.round((months - wholeMonths) * 30);
  if (wholeMonths !== 0) {
    result.setMonth(result.getMonth() + wholeMonths);
  }
  if (fractionalDays !== 0) {
    result.setDate(result.getDate() + fractionalDays);
  }
  return result;
}

export function evaluateUserAccess(user: UserRecord, nowMs = Date.now()): UserAccessEvaluation {
  const rawRemaining = Math.max(0, user.total_credit_tts - user.used_credit_tts);

  if (user.fraud) {
    return {
      status: 'fraud',
      canGenerate: false,
      reason: 'تم التحقق من هذا الحساب مسبقاً. لا يمكن إعادة تعبئة الرصيد.',
      remainingCredits: rawRemaining,
      effectiveRemainingCredits: 0,
      remainingMs: 0,
    };
  }

  if (user.banned) {
    return {
      status: 'banned',
      canGenerate: false,
      reason: user.ban_reason ? `تم حظر هذا الحساب: ${user.ban_reason}` : 'تم حظر هذا الحساب من قبل الإدارة.',
      remainingCredits: rawRemaining,
      effectiveRemainingCredits: 0,
      remainingMs: null,
    };
  }

  if (user.subscription.terminated) {
    return {
      status: 'expired',
      canGenerate: false,
      reason: 'انتهت صلاحية اشتراكك أو تم إنهاؤها. يرجى التجديد من الإدارة.',
      remainingCredits: rawRemaining,
      effectiveRemainingCredits: 0,
      remainingMs: 0,
    };
  }

  if (user.subscription.paused) {
    return {
      status: 'paused',
      canGenerate: false,
      reason: 'تم إيقاف صلاحية اشتراكك مؤقتاً من قبل الإدارة.',
      remainingCredits: rawRemaining,
      effectiveRemainingCredits: 0,
      remainingMs: user.subscription.paused_remaining_ms,
    };
  }

  let remainingMs: number | null = null;
  if (user.subscription.expires_at) {
    const expiresMs = Date.parse(user.subscription.expires_at);
    if (!Number.isNaN(expiresMs)) {
      remainingMs = Math.max(0, expiresMs - nowMs);
      if (remainingMs <= 0) {
        return {
          status: 'expired',
          canGenerate: false,
          reason: 'انتهت مدة صلاحية اشتراكك. يرجى تجديد المدة لاستعادة الرصيد.',
          remainingCredits: rawRemaining,
          effectiveRemainingCredits: 0,
          remainingMs: 0,
        };
      }
    }
  }

  if (rawRemaining <= 0) {
    return {
      status: 'active',
      canGenerate: false,
      reason: 'active your account',
      remainingCredits: 0,
      effectiveRemainingCredits: 0,
      remainingMs,
    };
  }

  return {
    status: 'active',
    canGenerate: true,
    reason: null,
    remainingCredits: rawRemaining,
    effectiveRemainingCredits: rawRemaining,
    remainingMs,
  };
}

function deriveDisplayName(email: string, userId: string): string {
  if (email && email.includes('@')) {
    return email.split('@')[0];
  }
  if (email) return email;
  return userId;
}

interface UserRow {
  user_id: string;
  name: string;
  email: string;
  total_credit_tts: number;
  used_credit_tts: number;
  sub_months: number;
  sub_started_at: string | null;
  sub_expires_at: string | null;
  sub_paused: number;
  sub_paused_remaining_ms: number | null;
  sub_terminated: number;
  banned: number;
  ban_reason: string;
  banned_at: string | null;
  fraud: number;
  ip: string;
  browser_fingerprint: string;
  session_revoked_at: string | null;
  last_welcome_shown_date: string;
  created_at: string;
  last_active_at: string;
}

function mapUserRow(row: UserRow, auditLogs: AuditLogEntry[] = []): UserRecord {
  return {
    user_id: row.user_id,
    name: row.name,
    email: row.email,
    total_credit_tts: row.total_credit_tts,
    used_credit_tts: row.used_credit_tts,
    subscription: {
      months: row.sub_months,
      started_at: row.sub_started_at,
      expires_at: row.sub_expires_at,
      paused: Boolean(row.sub_paused),
      paused_remaining_ms: row.sub_paused_remaining_ms,
      terminated: Boolean(row.sub_terminated),
    },
    banned: Boolean(row.banned),
    ban_reason: row.ban_reason || '',
    banned_at: row.banned_at,
    fraud: Boolean(row.fraud),
    ip: row.ip || '',
    browser_fingerprint: row.browser_fingerprint || '',
    session_revoked_at: row.session_revoked_at,
    last_welcome_shown_date: row.last_welcome_shown_date || '',
    created_at: row.created_at,
    last_active_at: row.last_active_at,
    audit_logs: auditLogs,
  };
}

interface GenerationRow {
  id: string;
  user_id: string;
  email: string;
  filename: string;
  r2_key: string;
  voice_name: string;
  dialect: string;
  language: string;
  text_preview: string;
  char_count: number;
  credits_deducted: number;
  duration_seconds: number;
  status: 'success' | 'failed';
  error_message: string | null;
  created_at: string;
  expires_at: string | null;
  is_deleted: number;
  deleted_at: string | null;
  delete_attempts: number;
  last_delete_error: string | null;
}

function mapGenerationRow(row: GenerationRow): GenerationRecord {
  return {
    id: row.id,
    user_id: row.user_id,
    email: row.email,
    filename: row.filename,
    r2_key: row.r2_key,
    voice_name: row.voice_name,
    dialect: row.dialect,
    language: row.language,
    text_preview: row.text_preview,
    char_count: row.char_count,
    credits_deducted: row.credits_deducted,
    duration_seconds: row.duration_seconds,
    status: row.status,
    error_message: row.error_message || undefined,
    created_at: row.created_at,
    expires_at: row.expires_at,
    is_deleted: Boolean(row.is_deleted),
    deleted_at: row.deleted_at,
    delete_attempts: row.delete_attempts,
    last_delete_error: row.last_delete_error,
  };
}

export class D1DatabaseRepo {
  constructor(private readonly db: D1Database) {}

  async getUser(userId: string, withAuditLogs = false): Promise<UserRecord | undefined> {
    const row = await this.db
      .prepare('SELECT * FROM users WHERE user_id = ? LIMIT 1')
      .bind(userId)
      .first<UserRow>();
    if (!row) return undefined;

    let auditLogs: AuditLogEntry[] = [];
    if (withAuditLogs) {
      const logsRes = await this.db
        .prepare('SELECT id, timestamp, action, details, admin FROM audit_logs WHERE user_id = ? ORDER BY timestamp DESC LIMIT 100')
        .bind(userId)
        .all<AuditLogEntry>();
      auditLogs = logsRes.results || [];
    }

    return mapUserRow(row, auditLogs);
  }

  async getUsers(): Promise<UserRecord[]> {
    const res = await this.db
      .prepare('SELECT * FROM users ORDER BY created_at DESC')
      .all<UserRow>();
    return (res.results || []).map((r) => mapUserRow(r));
  }

  async hasFingerprintElsewhere(fingerprint: string, excludeUserId?: string): Promise<boolean> {
    if (!fingerprint) return false;
    const row = excludeUserId
      ? await this.db
          .prepare('SELECT 1 AS found FROM users WHERE browser_fingerprint = ? AND user_id != ? LIMIT 1')
          .bind(fingerprint, excludeUserId)
          .first<{ found: number }>()
      : await this.db
          .prepare('SELECT 1 AS found FROM users WHERE browser_fingerprint = ? LIMIT 1')
          .bind(fingerprint)
          .first<{ found: number }>();
    return Boolean(row?.found);
  }

  async isDuplicateAntiFraud(
    userId: string,
    fingerprint?: string | null,
    cookieId?: string | null,
  ): Promise<boolean> {
    if (!userId || userId === 'null' || userId === 'undefined') return false;

    if (fingerprint) {
      const fpRow = await this.db
        .prepare('SELECT 1 AS found FROM antifraud_fp WHERE fingerprint = ? AND user_id != ? LIMIT 1')
        .bind(fingerprint, userId)
        .first<{ found: number }>();
      if (fpRow?.found) return true;
    }

    if (cookieId) {
      const cookieRow = await this.db
        .prepare('SELECT 1 AS found FROM antifraud_cookie WHERE cookie_id = ? AND user_id != ? LIMIT 1')
        .bind(cookieId, userId)
        .first<{ found: number }>();
      if (cookieRow?.found) return true;
    }

    return false;
  }

  async trackAntiFraud(
    userId: string,
    fingerprint?: string | null,
    cookieId?: string | null,
  ): Promise<void> {
    if (!userId || userId === 'null' || userId === 'undefined') return;
    const now = new Date().toISOString();
    const stmts: D1PreparedStatement[] = [];
    if (fingerprint) {
      stmts.push(
        this.db
          .prepare('INSERT OR IGNORE INTO antifraud_fp (fingerprint, user_id, created_at) VALUES (?, ?, ?)')
          .bind(fingerprint, userId, now),
      );
    }
    if (cookieId) {
      stmts.push(
        this.db
          .prepare('INSERT OR IGNORE INTO antifraud_cookie (cookie_id, user_id, created_at) VALUES (?, ?, ?)')
          .bind(cookieId, userId, now),
      );
    }
    if (stmts.length > 0) {
      await this.db.batch(stmts);
    }
  }

  async createOrGetUser(params: {
    user_id: string;
    email: string;
    ip: string;
    browser_fingerprint?: string | null;
    isFraud?: boolean;
  }): Promise<{ user: UserRecord; created: boolean }> {
    const existing = await this.getUser(params.user_id);
    const now = new Date().toISOString();

    if (existing) {
      let nextName = existing.name;
      const nextEmail = params.email && params.email !== existing.email ? params.email : existing.email;
      if (params.email && (!existing.name || existing.name === existing.user_id)) {
        nextName = deriveDisplayName(params.email, params.user_id);
      }
      const nextIp = params.ip || existing.ip;
      const nextFp = existing.browser_fingerprint || params.browser_fingerprint || '';

      await this.db
        .prepare(
          'UPDATE users SET name = ?, email = ?, ip = ?, browser_fingerprint = ?, last_active_at = ? WHERE user_id = ?',
        )
        .bind(nextName, nextEmail, nextIp, nextFp, now, params.user_id)
        .run();

      existing.name = nextName;
      existing.email = nextEmail;
      existing.ip = nextIp;
      existing.browser_fingerprint = nextFp;
      existing.last_active_at = now;
      return { user: existing, created: false };
    }

    const isFraud = Boolean(params.isFraud);
    const displayName = deriveDisplayName(params.email, params.user_id);
    const totalCredits = isFraud ? 0 : 2;
    const logId = crypto.randomUUID();
    const action = isFraud ? 'FRAUD_FLAGGED' : 'ACCOUNT_CREATED';
    const details = isFraud
      ? 'تم رصد تطابق بصمة جهاز لحساب سابق.'
      : 'تم إنشاء الحساب برصيد تجريبي (2 كريديت).';

    const stmts: D1PreparedStatement[] = [
      this.db
        .prepare(
          `INSERT INTO users (
            user_id, name, email, total_credit_tts, used_credit_tts,
            sub_months, sub_started_at, sub_expires_at, sub_paused, sub_paused_remaining_ms, sub_terminated,
            banned, ban_reason, banned_at, fraud, ip, browser_fingerprint,
            session_revoked_at, last_welcome_shown_date, created_at, last_active_at
          ) VALUES (?, ?, ?, ?, 0, 0, NULL, NULL, 0, NULL, 0, 0, '', NULL, ?, ?, ?, NULL, '', ?, ?)`,
        )
        .bind(
          params.user_id,
          displayName,
          params.email || '',
          totalCredits,
          isFraud ? 1 : 0,
          params.ip || '',
          params.browser_fingerprint || '',
          now,
          now,
        ),
      this.db
        .prepare('INSERT INTO audit_logs (id, user_id, timestamp, action, details, admin) VALUES (?, ?, ?, ?, ?, ?)')
        .bind(logId, params.user_id, now, action, details, 'system'),
    ];

    if (isFraud) {
      stmts.push(
        this.db
          .prepare('INSERT INTO alerts (id, type, message, user_id, created_at) VALUES (?, ?, ?, ?, ?)')
          .bind(
            crypto.randomUUID(),
            'ban',
            `تم رصد محاولة حساب مكرر (${params.email || params.user_id})`,
            params.user_id,
            now,
          ),
      );
    }

    await this.db.batch(stmts);
    const createdUser = await this.getUser(params.user_id, true);
    return { user: createdUser!, created: true };
  }

  async incrementUserCreditsUsed(userId: string): Promise<number> {
    const now = new Date().toISOString();
    const row = await this.db
      .prepare(
        'UPDATE users SET used_credit_tts = used_credit_tts + 1, last_active_at = ? WHERE user_id = ? RETURNING used_credit_tts',
      )
      .bind(now, userId)
      .first<{ used_credit_tts: number }>();
    return row?.used_credit_tts ?? 0;
  }

  async updateUserCredits(userId: string, totalCreditTts: number, usedCreditTts: number): Promise<void> {
    await this.db
      .prepare('UPDATE users SET total_credit_tts = ?, used_credit_tts = ? WHERE user_id = ?')
      .bind(totalCreditTts, usedCreditTts, userId)
      .run();
  }

  async updateUserSubscription(userId: string, sub: SubscriptionState): Promise<void> {
    await this.db
      .prepare(
        `UPDATE users SET
          sub_months = ?,
          sub_started_at = ?,
          sub_expires_at = ?,
          sub_paused = ?,
          sub_paused_remaining_ms = ?,
          sub_terminated = ?
         WHERE user_id = ?`,
      )
      .bind(
        sub.months,
        sub.started_at,
        sub.expires_at,
        sub.paused ? 1 : 0,
        sub.paused_remaining_ms,
        sub.terminated ? 1 : 0,
        userId,
      )
      .run();
  }

  async updateUserBan(userId: string, banned: boolean, banReason: string, bannedAt: string | null): Promise<void> {
    await this.db
      .prepare('UPDATE users SET banned = ?, ban_reason = ?, banned_at = ? WHERE user_id = ?')
      .bind(banned ? 1 : 0, banReason, bannedAt, userId)
      .run();
  }

  async resetUserSession(userId: string, revokedAt: string, resetState: boolean): Promise<void> {
    if (resetState) {
      await this.db
        .prepare(
          'UPDATE users SET session_revoked_at = ?, fraud = 0, banned = 0, ban_reason = \'\', banned_at = NULL WHERE user_id = ?',
        )
        .bind(revokedAt, userId)
        .run();
    } else {
      await this.db
        .prepare('UPDATE users SET session_revoked_at = ? WHERE user_id = ?')
        .bind(revokedAt, userId)
        .run();
    }
  }

  async updateLastWelcomeDate(userId: string, dateStr: string): Promise<void> {
    await this.db
      .prepare('UPDATE users SET last_welcome_shown_date = ? WHERE user_id = ?')
      .bind(dateStr, userId)
      .run();
  }

  async addAuditLog(userId: string, action: string, details: string, admin = 'zizoboos'): Promise<void> {
    await this.db
      .prepare('INSERT INTO audit_logs (id, user_id, timestamp, action, details, admin) VALUES (?, ?, ?, ?, ?, ?)')
      .bind(crypto.randomUUID(), userId, new Date().toISOString(), action, details, admin)
      .run();
  }

  async pushAlert(type: AlertEntry['type'], message: string, userId?: string): Promise<void> {
    await this.db
      .prepare('INSERT INTO alerts (id, type, message, user_id, created_at) VALUES (?, ?, ?, ?, ?)')
      .bind(crypto.randomUUID(), type, message, userId ?? null, new Date().toISOString())
      .run();
  }

  async getAlerts(limit = 20): Promise<AlertEntry[]> {
    const res = await this.db
      .prepare('SELECT id, type, message, user_id, created_at FROM alerts ORDER BY created_at DESC LIMIT ?')
      .bind(limit)
      .all<AlertEntry>();
    return res.results || [];
  }

  async recordGeneration(
    entry: Omit<GenerationRecord, 'id' | 'expires_at' | 'is_deleted' | 'deleted_at' | 'delete_attempts' | 'last_delete_error'>,
    retentionHours = DEFAULT_RETENTION_HOURS,
  ): Promise<GenerationRecord> {
    const id = crypto.randomUUID();
    const createdMs = Date.parse(entry.created_at) || Date.now();
    const expiresAt =
      entry.status === 'success' && entry.filename
        ? new Date(createdMs + retentionHours * 60 * 60 * 1000).toISOString()
        : null;

    await this.db
      .prepare(
        `INSERT INTO generations (
          id, user_id, email, filename, r2_key, voice_name, dialect, language,
          text_preview, char_count, credits_deducted, duration_seconds,
          status, error_message, created_at, expires_at, is_deleted, deleted_at, delete_attempts, last_delete_error
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, NULL, 0, NULL)`,
      )
      .bind(
        id,
        entry.user_id,
        entry.email || '',
        entry.filename || '',
        entry.r2_key || '',
        entry.voice_name || '',
        entry.dialect || '',
        entry.language || '',
        entry.text_preview || '',
        entry.char_count || 0,
        entry.credits_deducted || 0,
        entry.duration_seconds || 0,
        entry.status,
        entry.error_message || null,
        entry.created_at,
        expiresAt,
      )
      .run();

    return {
      id,
      ...entry,
      expires_at: expiresAt,
      is_deleted: false,
      deleted_at: null,
      delete_attempts: 0,
      last_delete_error: null,
    };
  }

  async getGenerations(userId?: string, limit = 5000): Promise<GenerationRecord[]> {
    const res = userId
      ? await this.db
          .prepare('SELECT * FROM generations WHERE user_id = ? ORDER BY created_at DESC LIMIT ?')
          .bind(userId, limit)
          .all<GenerationRow>()
      : await this.db
          .prepare('SELECT * FROM generations ORDER BY created_at DESC LIMIT ?')
          .bind(limit)
          .all<GenerationRow>();
    return (res.results || []).map(mapGenerationRow);
  }

  async getActiveUserHistory(userId: string, nowIso = new Date().toISOString()): Promise<GenerationRecord[]> {
    const res = await this.db
      .prepare(
        `SELECT * FROM generations
         WHERE user_id = ?
           AND status = 'success'
           AND is_deleted = 0
           AND filename != ''
           AND expires_at IS NOT NULL
           AND expires_at > ?
         ORDER BY created_at DESC
         LIMIT 200`,
      )
      .bind(userId, nowIso)
      .all<GenerationRow>();
    return (res.results || []).map(mapGenerationRow);
  }

  async getActiveGenerationForFile(
    userId: string,
    filename: string,
    nowIso = new Date().toISOString(),
  ): Promise<GenerationRecord | undefined> {
    const row = await this.db
      .prepare(
        `SELECT * FROM generations
         WHERE user_id = ?
           AND filename = ?
           AND status = 'success'
           AND is_deleted = 0
           AND (expires_at IS NULL OR expires_at > ?)
         LIMIT 1`,
      )
      .bind(userId, filename, nowIso)
      .first<GenerationRow>();
    return row ? mapGenerationRow(row) : undefined;
  }

  async getExpiredGenerationsBatch(nowIso: string, limit = 100): Promise<GenerationRecord[]> {
    const res = await this.db
      .prepare(
        `SELECT * FROM generations
         WHERE status = 'success'
           AND is_deleted = 0
           AND expires_at IS NOT NULL
           AND expires_at <= ?
         ORDER BY expires_at ASC
         LIMIT ?`,
      )
      .bind(nowIso, limit)
      .all<GenerationRow>();
    return (res.results || []).map(mapGenerationRow);
  }

  async markGenerationDeleted(id: string, deletedAtIso: string): Promise<void> {
    await this.db
      .prepare('UPDATE generations SET is_deleted = 1, deleted_at = ?, last_delete_error = NULL WHERE id = ?')
      .bind(deletedAtIso, id)
      .run();
  }

  async markGenerationDeleteFailed(id: string, errorMessage: string): Promise<number> {
    const row = await this.db
      .prepare(
        `UPDATE generations
         SET delete_attempts = delete_attempts + 1,
             last_delete_error = ?
         WHERE id = ?
         RETURNING delete_attempts`,
      )
      .bind(errorMessage.slice(0, 300), id)
      .first<{ delete_attempts: number }>();
    return row?.delete_attempts ?? 1;
  }

  async recordVisit(params: { page: string; referrer: string; visitor_id: string }): Promise<void> {
    const today = new Date().toISOString().slice(0, 10);
    const page = (params.page || '/').slice(0, 120);

    let source = 'مباشر (Direct)';
    if (params.referrer && params.referrer !== 'direct') {
      try {
        const url = new URL(params.referrer);
        source = url.hostname || 'مباشر (Direct)';
      } catch {
        source = params.referrer.slice(0, 80);
      }
    }

    const stmts: D1PreparedStatement[] = [
      this.db
        .prepare(
          'INSERT INTO visits (date, total_visits) VALUES (?, 1) ON CONFLICT(date) DO UPDATE SET total_visits = total_visits + 1',
        )
        .bind(today),
      this.db
        .prepare(
          'INSERT INTO visit_pages (date, page, count) VALUES (?, ?, 1) ON CONFLICT(date, page) DO UPDATE SET count = count + 1',
        )
        .bind(today, page),
      this.db
        .prepare(
          'INSERT INTO visit_sources (date, source, count) VALUES (?, ?, 1) ON CONFLICT(date, source) DO UPDATE SET count = count + 1',
        )
        .bind(today, source),
    ];

    if (params.visitor_id) {
      stmts.push(
        this.db
          .prepare('INSERT OR IGNORE INTO visit_unique_visitors (date, visitor_id) VALUES (?, ?)')
          .bind(today, params.visitor_id.slice(0, 128)),
      );
    }

    await this.db.batch(stmts);
  }

  async getVisitBuckets(daysBack = 185): Promise<Record<string, DailyVisitBucket>> {
    const cutoff = new Date(Date.now() - daysBack * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
    const [visitsRes, uniqueRes, sourcesRes, pagesRes] = await Promise.all([
      this.db.prepare('SELECT date, total_visits FROM visits WHERE date >= ?').bind(cutoff).all<{ date: string; total_visits: number }>(),
      this.db.prepare('SELECT date, visitor_id FROM visit_unique_visitors WHERE date >= ?').bind(cutoff).all<{ date: string; visitor_id: string }>(),
      this.db.prepare('SELECT date, source, count FROM visit_sources WHERE date >= ?').bind(cutoff).all<{ date: string; source: string; count: number }>(),
      this.db.prepare('SELECT date, page, count FROM visit_pages WHERE date >= ?').bind(cutoff).all<{ date: string; page: string; count: number }>(),
    ]);

    const buckets: Record<string, DailyVisitBucket> = {};
    const ensure = (d: string): DailyVisitBucket => {
      if (!buckets[d]) {
        buckets[d] = { date: d, total_visits: 0, unique_visitors: [], sources: {}, pages: {} };
      }
      return buckets[d];
    };

    for (const v of visitsRes.results || []) {
      ensure(v.date).total_visits = v.total_visits;
    }
    for (const u of uniqueRes.results || []) {
      ensure(u.date).unique_visitors.push(u.visitor_id);
    }
    for (const s of sourcesRes.results || []) {
      ensure(s.date).sources[s.source] = s.count;
    }
    for (const p of pagesRes.results || []) {
      ensure(p.date).pages[p.page] = p.count;
    }

    return buckets;
  }
}
