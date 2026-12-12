import fs from 'fs';
import path from 'path';
import crypto from 'crypto';

export interface AuditLogEntry {
  id: string;
  timestamp: string;
  action: string;
  details: string;
  admin: string;
}

export interface SubscriptionState {
  months: number;
  started_at: string | null;
  expires_at: string | null;
  paused: boolean;
  paused_remaining_ms: number | null;
  terminated: boolean;
}

export interface UserRecord {
  user_id: string;
  name: string;
  email: string;
  total_credit_tts: number;
  used_credit_tts: number;
  subscription: SubscriptionState;
  banned: boolean;
  ban_reason: string;
  banned_at: string | null;
  fraud: boolean;
  ip: string;
  browser_fingerprint: string;
  session_revoked_at: string | null;
  created_at: string;
  last_active_at: string;
  audit_logs: AuditLogEntry[];
}

export interface GenerationRecord {
  id: string;
  user_id: string;
  email: string;
  filename: string;
  voice_name: string;
  dialect: string;
  language: string;
  text_preview: string;
  char_count: number;
  credits_deducted: number;
  duration_seconds: number;
  status: 'success' | 'failed';
  error_message?: string;
  created_at: string;
}

export interface DailyVisitBucket {
  date: string; // YYYY-MM-DD
  total_visits: number;
  unique_visitors: string[];
  sources: Record<string, number>;
  pages: Record<string, number>;
}

export interface AlertEntry {
  id: string;
  type: 'expiry' | 'high_usage' | 'ban' | 'error' | 'info';
  message: string;
  user_id?: string;
  created_at: string;
}

export interface DatabaseSchema {
  users: Record<string, UserRecord>;
  generations: GenerationRecord[];
  visits: Record<string, DailyVisitBucket>;
  alerts: AlertEntry[];
}

export interface UserAccessEvaluation {
  status: 'active' | 'banned' | 'fraud' | 'expired' | 'paused';
  canGenerate: boolean;
  reason: string | null;
  remainingCredits: number;
  effectiveRemainingCredits: number;
  remainingMs: number | null;
}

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

export class LocalDatabase {
  private filePath: string;
  private data: DatabaseSchema = {
    users: {},
    generations: [],
    visits: {},
    alerts: [],
  };
  private writeQueue: Promise<void> = Promise.resolve();
  private loaded = false;

  constructor(baseDir: string) {
    this.filePath = path.join(baseDir, 'data', 'darja_voic_db.json');
  }

  async load(): Promise<void> {
    if (this.loaded) return;
    await fs.promises.mkdir(path.dirname(this.filePath), { recursive: true });
    try {
      const raw = await fs.promises.readFile(this.filePath, 'utf-8');
      const parsed = JSON.parse(raw) as Partial<DatabaseSchema>;
      this.data = {
        users: parsed.users || {},
        generations: Array.isArray(parsed.generations) ? parsed.generations : [],
        visits: parsed.visits || {},
        alerts: Array.isArray(parsed.alerts) ? parsed.alerts : [],
      };
      console.log(`✅ LocalDatabase loaded (${Object.keys(this.data.users).length} users, ${this.data.generations.length} generations).`);
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === 'ENOENT') {
        await this.persistNow();
        console.log(`✅ LocalDatabase initialized at ${this.filePath}`);
      } else {
        console.error('⚠️ Failed to parse LocalDatabase, starting fresh backup:', (err as Error).message);
        await this.persistNow();
      }
    }
    this.loaded = true;
  }

  private async persistNow(): Promise<void> {
    await fs.promises.mkdir(path.dirname(this.filePath), { recursive: true });
    const tmpPath = `${this.filePath}.${crypto.randomUUID()}.tmp`;
    const json = JSON.stringify(this.data, null, 2);
    await fs.promises.writeFile(tmpPath, json, { encoding: 'utf-8', mode: 0o600 });
    await fs.promises.rename(tmpPath, this.filePath);
  }

  save(): Promise<void> {
    this.writeQueue = this.writeQueue.then(() => this.persistNow()).catch((err) => {
      console.error('❌ LocalDatabase write error:', err);
    });
    return this.writeQueue;
  }

  getUsers(): UserRecord[] {
    return Object.values(this.data.users);
  }

  getUser(userId: string): UserRecord | undefined {
    return this.data.users[userId];
  }

  hasFingerprintElsewhere(fingerprint: string, excludeUserId?: string): boolean {
    if (!fingerprint) return false;
    for (const u of Object.values(this.data.users)) {
      if (u.user_id !== excludeUserId && u.browser_fingerprint && u.browser_fingerprint === fingerprint) {
        return true;
      }
    }
    return false;
  }

  createOrGetUser(params: {
    user_id: string;
    email: string;
    ip: string;
    browser_fingerprint?: string | null;
    isFraud?: boolean;
  }): { user: UserRecord; created: boolean } {
    const existing = this.data.users[params.user_id];
    const now = new Date().toISOString();
    if (existing) {
      let dirty = false;
      if (params.email && params.email !== existing.email) {
        existing.email = params.email;
        if (!existing.name || existing.name === existing.user_id) {
          existing.name = deriveDisplayName(params.email, params.user_id);
        }
        dirty = true;
      }
      if (params.ip && params.ip !== existing.ip) {
        existing.ip = params.ip;
        dirty = true;
      }
      if (params.browser_fingerprint && !existing.browser_fingerprint) {
        existing.browser_fingerprint = params.browser_fingerprint;
        dirty = true;
      }
      existing.last_active_at = now;
      dirty = true;
      if (dirty) void this.save();
      return { user: existing, created: false };
    }

    const isFraud = Boolean(params.isFraud);
    const user: UserRecord = {
      user_id: params.user_id,
      name: deriveDisplayName(params.email, params.user_id),
      email: params.email || '',
      total_credit_tts: isFraud ? 0 : 2,
      used_credit_tts: 0,
      subscription: {
        months: 0,
        started_at: null,
        expires_at: null,
        paused: false,
        paused_remaining_ms: null,
        terminated: false,
      },
      banned: false,
      ban_reason: '',
      banned_at: null,
      fraud: isFraud,
      ip: params.ip,
      browser_fingerprint: params.browser_fingerprint || '',
      session_revoked_at: null,
      created_at: now,
      last_active_at: now,
      audit_logs: [
        {
          id: crypto.randomUUID(),
          timestamp: now,
          action: isFraud ? 'FRAUD_FLAGGED' : 'ACCOUNT_CREATED',
          details: isFraud ? 'تم رصد تطابق بصمة جهاز لحساب سابق.' : 'تم إنشاء الحساب برصيد تجريبي (2 كريديت).',
          admin: 'system',
        },
      ],
    };
    this.data.users[params.user_id] = user;
    if (isFraud) {
      this.pushAlert('ban', `تم رصد محاولة حساب مكرر (${user.email || user.user_id})`, user.user_id);
    }
    void this.save();
    return { user, created: true };
  }

  addAuditLog(user: UserRecord, action: string, details: string, admin = 'zizoboos'): void {
    user.audit_logs.unshift({
      id: crypto.randomUUID(),
      timestamp: new Date().toISOString(),
      action,
      details,
      admin,
    });
    if (user.audit_logs.length > 100) {
      user.audit_logs.length = 100;
    }
  }

  pushAlert(type: AlertEntry['type'], message: string, userId?: string): void {
    this.data.alerts.unshift({
      id: crypto.randomUUID(),
      type,
      message,
      user_id: userId,
      created_at: new Date().toISOString(),
    });
    if (this.data.alerts.length > 150) {
      this.data.alerts.length = 150;
    }
  }

  recordGeneration(entry: Omit<GenerationRecord, 'id'>): GenerationRecord {
    const record: GenerationRecord = {
      id: crypto.randomUUID(),
      ...entry,
    };
    this.data.generations.unshift(record);
    if (this.data.generations.length > 5000) {
      this.data.generations.length = 5000;
    }
    void this.save();
    return record;
  }

  getGenerations(userId?: string): GenerationRecord[] {
    if (!userId) return this.data.generations;
    return this.data.generations.filter(g => g.user_id === userId);
  }

  recordVisit(params: { page: string; referrer: string; visitor_id: string }): void {
    const today = new Date().toISOString().slice(0, 10);
    let bucket = this.data.visits[today];
    if (!bucket) {
      bucket = {
        date: today,
        total_visits: 0,
        unique_visitors: [],
        sources: {},
        pages: {},
      };
      this.data.visits[today] = bucket;
    }
    bucket.total_visits += 1;
    if (params.visitor_id && !bucket.unique_visitors.includes(params.visitor_id)) {
      if (bucket.unique_visitors.length < 50000) {
        bucket.unique_visitors.push(params.visitor_id);
      }
    }
    const page = (params.page || '/').slice(0, 120);
    bucket.pages[page] = (bucket.pages[page] || 0) + 1;

    let source = 'مباشر (Direct)';
    if (params.referrer && params.referrer !== 'direct') {
      try {
        const url = new URL(params.referrer);
        source = url.hostname || 'مباشر (Direct)';
      } catch {
        source = params.referrer.slice(0, 80);
      }
    }
    bucket.sources[source] = (bucket.sources[source] || 0) + 1;
    void this.save();
  }

  getVisitBuckets(): Record<string, DailyVisitBucket> {
    return this.data.visits;
  }

  getAlerts(): AlertEntry[] {
    return this.data.alerts;
  }
}

function deriveDisplayName(email: string, userId: string): string {
  if (email && email.includes('@')) {
    return email.split('@')[0];
  }
  if (email) return email;
  return userId;
}
