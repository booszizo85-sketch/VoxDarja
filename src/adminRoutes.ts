import {
  ADMIN_COOKIE_NAME,
  createAdminSessionToken,
  parseCookies,
  serializeCookie,
  verifyAdminCredentials,
  verifyAdminSessionToken,
} from './crypto';
import { addMonthsToDate, D1DatabaseRepo, evaluateUserAccess } from './db';
import { jsonResponse, parseJsonBody } from './http';
import { Env, UserRecord } from './types';

function formatAdminUser(u: UserRecord) {
  const ev = evaluateUserAccess(u);
  return {
    user_id: u.user_id,
    name: u.name,
    email: u.email,
    total_credit_tts: u.total_credit_tts,
    used_credit_tts: u.used_credit_tts,
    remaining_credits: ev.remainingCredits,
    effective_remaining_credits: ev.effectiveRemainingCredits,
    status: ev.status,
    can_generate: ev.canGenerate,
    banned: u.banned,
    ban_reason: u.ban_reason,
    fraud: u.fraud,
    subscription: u.subscription,
    remaining_ms: ev.remainingMs,
    created_at: u.created_at,
    last_active_at: u.last_active_at,
  };
}

async function requireAdmin(request: Request, env: Env): Promise<string | Response> {
  const cookies = parseCookies(request);
  const admin = await verifyAdminSessionToken(env, cookies[ADMIN_COOKIE_NAME]);
  if (!admin) {
    return jsonResponse({ detail: 'غير مصرح. يرجى تسجيل الدخول للوحة التحكم.' }, 401);
  }
  return admin;
}

export async function handleAdminAndTrackingRoutes(
  request: Request,
  url: URL,
  env: Env,
  repo: D1DatabaseRepo,
): Promise<Response | null> {
  const path = url.pathname;
  const method = request.method.toUpperCase();
  const isProd = (env.APP_ENV || 'production') === 'production';

  // Public visit tracking
  if (method === 'POST' && path === '/api/track-visit') {
    let body: Record<string, unknown> = {};
    try {
      body = await parseJsonBody<Record<string, unknown>>(request);
    } catch {
      body = {};
    }
    const page = typeof body.page === 'string' ? body.page : '/';
    const referrer = typeof body.referrer === 'string' ? body.referrer : 'direct';
    const visitorId = typeof body.visitor_id === 'string' ? body.visitor_id.slice(0, 128) : '';
    await repo.recordVisit({ page, referrer, visitor_id: visitorId });
    return jsonResponse({ ok: true });
  }

  // Admin Login
  if (method === 'POST' && path === '/api/admin/login') {
    const body = await parseJsonBody<Record<string, unknown>>(request);
    const username = typeof body.username === 'string' ? body.username.trim() : '';
    const password = typeof body.password === 'string' ? body.password : '';

    if (!(await verifyAdminCredentials(env, username, password))) {
      return jsonResponse({ detail: 'اسم المستخدم أو كلمة المرور غير صحيحة.' }, 401);
    }

    const token = await createAdminSessionToken(env);
    const cookie = serializeCookie(ADMIN_COOKIE_NAME, token, {
      path: '/',
      httpOnly: true,
      secure: isProd,
      sameSite: 'Lax',
      maxAge: 60 * 60 * 24,
    });
    return jsonResponse({ authenticated: true, username }, 200, { 'Set-Cookie': cookie });
  }

  // Admin Logout
  if (method === 'POST' && path === '/api/admin/logout') {
    const cookie = serializeCookie(ADMIN_COOKIE_NAME, '', {
      path: '/',
      httpOnly: true,
      secure: isProd,
      sameSite: 'Lax',
      maxAge: 0,
    });
    return jsonResponse({ ok: true }, 200, { 'Set-Cookie': cookie });
  }

  // Admin Session Check
  if (method === 'GET' && path === '/api/admin/me') {
    const cookies = parseCookies(request);
    const admin = await verifyAdminSessionToken(env, cookies[ADMIN_COOKIE_NAME]);
    if (!admin) {
      return jsonResponse({ authenticated: false }, 401);
    }
    return jsonResponse({ authenticated: true, username: admin });
  }

  // Overview Analytics
  if (method === 'GET' && path === '/api/admin/overview') {
    const adminOrRes = await requireAdmin(request, env);
    if (adminOrRes instanceof Response) return adminOrRes;

    const now = Date.now();
    const [users, generations, visitBuckets, alerts] = await Promise.all([
      repo.getUsers(),
      repo.getGenerations(undefined, 5000),
      repo.getVisitBuckets(185),
      repo.getAlerts(20),
    ]);

    const ms30d = 30 * 24 * 60 * 60 * 1000;
    const ms7d = 7 * 24 * 60 * 60 * 1000;
    const ms24h = 24 * 60 * 60 * 1000;

    let activeUsers = 0;
    let bannedUsers = 0;
    let fraudUsers = 0;
    let expiredUsers = 0;
    let pausedUsers = 0;
    let expiringSoonCount = 0;
    let activeSubscriptions = 0;
    let expiredSubscriptions = 0;

    let recent30Users = 0;
    let prev30Users = 0;
    let totalDistributedCredits = 0;
    let totalConsumedCredits = 0;

    for (const u of users) {
      const ev = evaluateUserAccess(u, now);
      if (ev.status === 'banned') bannedUsers++;
      else if (ev.status === 'fraud') fraudUsers++;
      else if (ev.status === 'expired') expiredUsers++;
      else if (ev.status === 'paused') pausedUsers++;
      else activeUsers++;

      if (u.subscription.months > 0 || u.subscription.expires_at || u.subscription.terminated) {
        if (ev.status === 'expired') {
          expiredSubscriptions++;
        } else if (ev.status === 'active') {
          activeSubscriptions++;
          if (ev.remainingMs !== null && ev.remainingMs > 0 && ev.remainingMs <= ms7d) {
            expiringSoonCount++;
          }
        }
      }

      const createdMs = Date.parse(u.created_at);
      if (!Number.isNaN(createdMs)) {
        if (now - createdMs <= ms30d) recent30Users++;
        else if (now - createdMs <= ms30d * 2) prev30Users++;
      }

      totalDistributedCredits += u.total_credit_tts;
      totalConsumedCredits += u.used_credit_tts;
    }

    const growthPercent =
      prev30Users === 0
        ? recent30Users > 0
          ? 100
          : 0
        : Math.round(((recent30Users - prev30Users) / prev30Users) * 100);

    const todayStr = new Date(now).toISOString().slice(0, 10);
    let dailyVisits = 0;
    let weeklyVisits = 0;
    let monthlyVisits = 0;
    const uniqueSet = new Set<string>();
    const sourceTotals: Record<string, number> = {};
    const pageTotals: Record<string, number> = {};

    for (const bucket of Object.values(visitBuckets)) {
      const bucketMs = Date.parse(bucket.date + 'T00:00:00Z');
      const ageMs = now - bucketMs;
      if (bucket.date === todayStr) dailyVisits += bucket.total_visits;
      if (ageMs <= ms7d) weeklyVisits += bucket.total_visits;
      if (ageMs <= ms30d) {
        monthlyVisits += bucket.total_visits;
        for (const vid of bucket.unique_visitors) uniqueSet.add(vid);
        for (const [src, cnt] of Object.entries(bucket.sources)) {
          sourceTotals[src] = (sourceTotals[src] || 0) + cnt;
        }
        for (const [pg, cnt] of Object.entries(bucket.pages)) {
          pageTotals[pg] = (pageTotals[pg] || 0) + cnt;
        }
      }
    }

    const topSources = Object.entries(sourceTotals)
      .sort((a, b) => b[1] - a[1])
      .slice(0, 5)
      .map(([name, count]) => ({ name, count }));

    const topPages = Object.entries(pageTotals)
      .sort((a, b) => b[1] - a[1])
      .slice(0, 5)
      .map(([name, count]) => ({ name, count }));

    let successCount = 0;
    let failedCount = 0;
    let totalDurationSeconds = 0;
    let creditsLast7d = 0;
    const voiceCounts: Record<string, number> = {};
    const dialectCounts: Record<string, number> = {};

    for (const g of generations) {
      if (g.status === 'success') {
        successCount++;
        totalDurationSeconds += g.duration_seconds || 0;
        if (g.voice_name) voiceCounts[g.voice_name] = (voiceCounts[g.voice_name] || 0) + 1;
        if (g.dialect) dialectCounts[g.dialect] = (dialectCounts[g.dialect] || 0) + 1;
        const gMs = Date.parse(g.created_at);
        if (!Number.isNaN(gMs) && now - gMs <= ms7d) {
          creditsLast7d += g.credits_deducted || 0;
        }
      } else {
        failedCount++;
      }
    }

    const totalClips = successCount + failedCount;
    const successRate = totalClips > 0 ? Math.round((successCount / totalClips) * 100) : 100;
    const dailyConsumptionRate = Number((creditsLast7d / 7).toFixed(1));

    const topVoices = Object.entries(voiceCounts)
      .sort((a, b) => b[1] - a[1])
      .slice(0, 6)
      .map(([name, count]) => ({ name, count }));

    const topDialects = Object.entries(dialectCounts)
      .sort((a, b) => b[1] - a[1])
      .slice(0, 6)
      .map(([name, count]) => ({ name, count }));

    const dailySeries: Array<{ label: string; credits: number; generations: number; visits: number }> = [];
    for (let i = 13; i >= 0; i--) {
      const d = new Date(now - i * ms24h).toISOString().slice(0, 10);
      const bucket = visitBuckets[d];
      const dayGens = generations.filter((g) => g.created_at.startsWith(d) && g.status === 'success');
      dailySeries.push({
        label: d.slice(5),
        credits: dayGens.reduce((acc, g) => acc + (g.credits_deducted || 0), 0),
        generations: dayGens.length,
        visits: bucket ? bucket.total_visits : 0,
      });
    }

    const weeklySeries: Array<{ label: string; credits: number; generations: number; visits: number }> = [];
    for (let w = 7; w >= 0; w--) {
      const endMs = now - w * ms7d;
      const startMs = endMs - ms7d;
      const label = `أسبوع -${w === 0 ? 'الحالي' : w}`;
      const wGens = generations.filter((g) => {
        const t = Date.parse(g.created_at);
        return g.status === 'success' && !Number.isNaN(t) && t > startMs && t <= endMs;
      });
      let wVisits = 0;
      for (const b of Object.values(visitBuckets)) {
        const bt = Date.parse(b.date + 'T12:00:00Z');
        if (bt > startMs && bt <= endMs) wVisits += b.total_visits;
      }
      weeklySeries.push({
        label,
        credits: wGens.reduce((acc, g) => acc + (g.credits_deducted || 0), 0),
        generations: wGens.length,
        visits: wVisits,
      });
    }

    const monthlySeries: Array<{ label: string; credits: number; generations: number; visits: number }> = [];
    for (let m = 5; m >= 0; m--) {
      const d = new Date(now);
      d.setMonth(d.getMonth() - m);
      const ym = d.toISOString().slice(0, 7);
      const mGens = generations.filter((g) => g.created_at.startsWith(ym) && g.status === 'success');
      let mVisits = 0;
      for (const b of Object.values(visitBuckets)) {
        if (b.date.startsWith(ym)) mVisits += b.total_visits;
      }
      monthlySeries.push({
        label: ym,
        credits: mGens.reduce((acc, g) => acc + (g.credits_deducted || 0), 0),
        generations: mGens.length,
        visits: mVisits,
      });
    }

    return jsonResponse({
      usersStats: {
        total: users.length,
        growthPercent,
        active: activeUsers,
        banned: bannedUsers,
        fraud: fraudUsers,
        expired: expiredUsers,
        paused: pausedUsers,
      },
      visitsStats: {
        daily: dailyVisits,
        weekly: weeklyVisits,
        monthly: monthlyVisits,
        uniqueVisitors30d: uniqueSet.size,
        topSources,
        topPages,
      },
      creditsStats: {
        totalDistributed: totalDistributedCredits,
        totalConsumed: totalConsumedCredits,
        totalRemaining: Math.max(0, totalDistributedCredits - totalConsumedCredits),
        dailyConsumptionRate,
      },
      audioStats: {
        totalClips,
        totalDurationSeconds: Math.round(totalDurationSeconds),
        successCount,
        failedCount,
        successRate,
      },
      subscriptionsStats: {
        activeSubscriptions,
        expiredSubscriptions,
        expiringSoonCount,
      },
      charts: {
        daily: dailySeries,
        weekly: weeklySeries,
        monthly: monthlySeries,
      },
      topVoices,
      topDialects,
      recentOperations: generations.slice(0, 15),
      alerts,
    });
  }

  // List Users
  if (method === 'GET' && path === '/api/admin/users') {
    const adminOrRes = await requireAdmin(request, env);
    if (adminOrRes instanceof Response) return adminOrRes;

    const users = (await repo.getUsers()).map(formatAdminUser);
    return jsonResponse({ users });
  }

  // Match /api/admin/users/:userId/...
  const userRouteMatch = /^\/api\/admin\/users\/([^/]+)\/(details|credits|subscription|ban|reset-session)$/.exec(path);
  if (userRouteMatch) {
    const adminOrRes = await requireAdmin(request, env);
    if (adminOrRes instanceof Response) return adminOrRes;
    const admin = adminOrRes;

    const userId = decodeURIComponent(userRouteMatch[1]);
    const subRoute = userRouteMatch[2];
    const user = await repo.getUser(userId, subRoute === 'details');
    if (!user) return jsonResponse({ detail: 'العميل غير موجود.' }, 404);

    if (method === 'GET' && subRoute === 'details') {
      const ev = evaluateUserAccess(user);
      const generations = await repo.getGenerations(userId, 50);
      return jsonResponse({
        user: { ...user, evaluation: ev },
        generations,
        audit_logs: user.audit_logs,
      });
    }

    if (method === 'POST' && subRoute === 'credits') {
      const body = await parseJsonBody<Record<string, unknown>>(request);
      const action = typeof body.action === 'string' ? body.action : '';
      const amount = Number(body.amount);
      if (!Number.isFinite(amount) || amount < 0 || amount > 1_000_000) {
        return jsonResponse({ detail: 'قيمة الرصيد غير صالحة.' }, 400);
      }
      const intAmount = Math.floor(amount);

      let logDetails = '';
      if (action === 'add') {
        user.total_credit_tts += intAmount;
        logDetails = `إضافة ${intAmount} كريديت (الحد الإجمالي: ${user.total_credit_tts})`;
      } else if (action === 'deduct') {
        const currentRemaining = Math.max(0, user.total_credit_tts - user.used_credit_tts);
        const deduct = Math.min(currentRemaining, intAmount);
        user.total_credit_tts = Math.max(user.used_credit_tts, user.total_credit_tts - deduct);
        logDetails = `خصم ${deduct} كريديت (المتبقي: ${Math.max(0, user.total_credit_tts - user.used_credit_tts)})`;
      } else if (action === 'set_total') {
        user.total_credit_tts = intAmount;
        if (user.used_credit_tts > user.total_credit_tts) {
          user.used_credit_tts = user.total_credit_tts;
        }
        logDetails = `تعيين الحد الإجمالي للكريديت إلى ${intAmount}`;
      } else if (action === 'set_remaining') {
        user.total_credit_tts = user.used_credit_tts + intAmount;
        logDetails = `تعيين الرصيد المتبقي إلى ${intAmount}`;
      } else {
        return jsonResponse({ detail: 'إجراء الرصيد غير مدعوم.' }, 400);
      }

      await repo.updateUserCredits(userId, user.total_credit_tts, user.used_credit_tts);
      await repo.addAuditLog(userId, 'CREDITS_UPDATED', logDetails, admin);
      return jsonResponse({ ok: true, user: formatAdminUser(user) });
    }

    if (method === 'POST' && subRoute === 'subscription') {
      const body = await parseJsonBody<Record<string, unknown>>(request);
      const action = typeof body.action === 'string' ? body.action : '';
      const now = new Date();
      let logDetails = '';

      if (action === 'set_months' || action === 'edit_months') {
        const months = Number(body.months);
        if (!Number.isFinite(months) || months < 0 || months > 120) {
          return jsonResponse({ detail: 'عدد الشهور غير صالح (0 إلى 120).' }, 400);
        }
        if (months === 0) {
          user.subscription = {
            months: 0,
            started_at: now.toISOString(),
            expires_at: now.toISOString(),
            paused: false,
            paused_remaining_ms: 0,
            terminated: true,
          };
          logDetails = 'إنهاء الصلاحية بتعيين 0 شهر.';
        } else {
          const expires = addMonthsToDate(now, months);
          user.subscription = {
            months,
            started_at: now.toISOString(),
            expires_at: expires.toISOString(),
            paused: false,
            paused_remaining_ms: null,
            terminated: false,
          };
          logDetails = `تفعيل/تعديل عداد الصلاحية إلى ${months} شهر (ينتهي في ${expires.toISOString().slice(0, 10)})`;
        }
      } else if (action === 'reset') {
        const months = user.subscription.months > 0 ? user.subscription.months : 1;
        const expires = addMonthsToDate(now, months);
        user.subscription = {
          months,
          started_at: now.toISOString(),
          expires_at: expires.toISOString(),
          paused: false,
          paused_remaining_ms: null,
          terminated: false,
        };
        logDetails = `إعادة ضبط عداد الصلاحية لمدة ${months} شهر.`;
      } else if (action === 'pause') {
        if (!user.subscription.expires_at || user.subscription.terminated) {
          return jsonResponse({ detail: 'لا يوجد اشتراك نشط لإيقافه مؤقتاً.' }, 400);
        }
        const remaining = Math.max(0, Date.parse(user.subscription.expires_at) - now.getTime());
        user.subscription.paused = true;
        user.subscription.paused_remaining_ms = remaining;
        logDetails = 'إيقاف عداد الصلاحية مؤقتاً.';
      } else if (action === 'resume') {
        if (!user.subscription.paused) {
          return jsonResponse({ detail: 'العداد ليس متوقفاً مؤقتاً.' }, 400);
        }
        const rem = user.subscription.paused_remaining_ms || 0;
        user.subscription.paused = false;
        user.subscription.expires_at = new Date(now.getTime() + rem).toISOString();
        user.subscription.paused_remaining_ms = null;
        logDetails = 'استئناف عداد الصلاحية.';
      } else if (action === 'terminate') {
        user.subscription.terminated = true;
        user.subscription.paused = false;
        user.subscription.paused_remaining_ms = 0;
        user.subscription.expires_at = now.toISOString();
        logDetails = 'إنهاء الصلاحية فوراً من الإدارة (توقف الرصيد تلقائياً).';
        await repo.pushAlert('expiry', `تم إنهاء صلاحية حساب ${user.email || user.user_id} يدوياً.`, user.user_id);
      } else {
        return jsonResponse({ detail: 'إجراء الصلاحية غير مدعوم.' }, 400);
      }

      await repo.updateUserSubscription(userId, user.subscription);
      await repo.addAuditLog(userId, 'SUBSCRIPTION_UPDATED', logDetails, admin);
      return jsonResponse({ ok: true, user: formatAdminUser(user) });
    }

    if (method === 'POST' && subRoute === 'ban') {
      const body = await parseJsonBody<Record<string, unknown>>(request);
      const banned = Boolean(body.banned);
      const reason = typeof body.reason === 'string' ? body.reason.trim().slice(0, 300) : '';

      user.banned = banned;
      user.ban_reason = banned ? reason : '';
      user.banned_at = banned ? new Date().toISOString() : null;

      const details = banned
        ? `حظر العميل${reason ? ` — السبب: ${reason}` : ''}`
        : 'فك الحظر عن العميل';

      await repo.updateUserBan(userId, user.banned, user.ban_reason, user.banned_at);
      await repo.addAuditLog(userId, banned ? 'USER_BANNED' : 'USER_UNBANNED', details, admin);
      if (banned) {
        await repo.pushAlert(
          'ban',
          `تم حظر العميل ${user.email || user.user_id}${reason ? `: ${reason}` : ''}`,
          user.user_id,
        );
      }
      return jsonResponse({ ok: true, user: formatAdminUser(user) });
    }

    if (method === 'POST' && subRoute === 'reset-session') {
      const body = await parseJsonBody<Record<string, unknown>>(request);
      const action = typeof body.action === 'string' ? body.action : 'force_logout';

      const revokedAt = new Date().toISOString();
      user.session_revoked_at = revokedAt;
      let details = 'تسجيل خروج فوري من جميع الجلسات النشطة.';
      const resetState = action === 'reset_state';
      if (resetState) {
        user.fraud = false;
        user.banned = false;
        user.ban_reason = '';
        user.banned_at = null;
        details = 'إعادة تعيين حالة الحساب وتسجيل خروج فوري من الجلسات.';
      }

      await repo.resetUserSession(userId, revokedAt, resetState);
      await repo.addAuditLog(userId, 'SESSION_RESET', details, admin);
      return jsonResponse({ ok: true, user: formatAdminUser(user) });
    }
  }

  return null;
}
