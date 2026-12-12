export interface Env {
  DB: D1Database;
  R2_BUCKET: R2Bucket;
  ASSETS: Fetcher;

  // Secrets (configured via `wrangler secret put` or Cloudflare Dashboard)
  GEMINI_API_KEYS: string;
  CLERK_SECRET_KEY: string;
  COOKIE_SECRET?: string;
  MEDIA_SIGNING_SECRET: string;
  ADMIN_USERNAME?: string;
  ADMIN_PASSWORD: string;

  // Public Vars
  APP_ENV?: string;
  CORS_ORIGINS?: string;
  AUDIO_RETENTION_HOURS?: string;
}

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
  last_welcome_shown_date?: string;
  created_at: string;
  last_active_at: string;
  audit_logs: AuditLogEntry[];
}

export interface GenerationRecord {
  id: string;
  user_id: string;
  email: string;
  filename: string;
  r2_key?: string;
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
  expires_at?: string | null;
  is_deleted?: boolean;
  deleted_at?: string | null;
  delete_attempts?: number;
  last_delete_error?: string | null;
}

export interface DailyVisitBucket {
  date: string;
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

export interface UserAccessEvaluation {
  status: 'active' | 'banned' | 'fraud' | 'expired' | 'paused';
  canGenerate: boolean;
  reason: string | null;
  remainingCredits: number;
  effectiveRemainingCredits: number;
  remainingMs: number | null;
}

export class AppError extends Error {
  constructor(public statusCode: number, message: string) {
    super(message);
    this.name = 'AppError';
  }
}
