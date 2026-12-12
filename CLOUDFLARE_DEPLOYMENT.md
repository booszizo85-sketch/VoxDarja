# دليل النشر والتشغيل على Cloudflare — VOX Darja Studio

تم تهيئة المشروع للعمل بالكامل على بنية **Cloudflare** باستخدام:
- **Cloudflare Workers + Static Assets** (`src/worker.ts` + `./public`)
- **Cloudflare D1** (`migrations/0001_init.sql`) لتخزين بيانات العملاء، الاشتراكات، سجل التوليدات، الزيارات، والتنبيهات.
- **Cloudflare R2** (`vox-darja-audio`) لتخزين الملفات الصوتية بشكل خاص (Private) بدون روابط عامة.
- **Cron Triggers** (`*/15 * * * *`) لتشغيل `cleanupExpiredRecordings` كل 15 دقيقة وحذف الملفات التي تجاوزت **72 ساعة** نهائياً من R2 وتحديث D1.

---

## 1. المتطلبات المسبقة
- Node.js 20+ و npm
- حساب Cloudflare مع تفعيل R2
- تسجيل الدخول عبر Wrangler:
```bash
npm install
npx wrangler login
```

---

## 2. إنشاء قاعدة بيانات Cloudflare D1 وتطبيق الجداول
```bash
npx wrangler d1 create vox_darja_db
```
انسخ `database_id` الناتج وضعه في ملف `wrangler.toml` مكان `REPLACE_WITH_YOUR_D1_DATABASE_ID`، ثم طبّق التهجير:
```bash
npm run db:migrate:remote
```

---

## 3. إنشاء حاوية Cloudflare R2 (خاصة / Private)
```bash
npx wrangler r2 bucket create vox-darja-audio
```
- تأكد من أن الحاوية **Private** (لا تفعّل Public Access أو `r2.dev`).
- *(اختياري كطبقة احتياطية إضافية)*: من لوحة Cloudflare > R2 > `vox-darja-audio` > Settings > Object lifecycle rules، أضف قاعدة حذف بعد **3 أيام** على البادئة `users/`.

---

## 4. إضافة الأسرار والمتغيرات (Cloudflare Secrets)
لا تضع أي مفاتيح سرية في `wrangler.toml` أو كود الواجهة الأمامية. أضفها عبر `wrangler secret put` أو من لوحة Cloudflare Worker > Settings > Variables and Secrets:

```bash
npx wrangler secret put GEMINI_API_KEYS
npx wrangler secret put CLERK_SECRET_KEY
npx wrangler secret put MEDIA_SIGNING_SECRET
npx wrangler secret put COOKIE_SECRET
npx wrangler secret put ADMIN_PASSWORD
```
*(اختياري)* إذا أردت تغيير اسم مستخدم لوحة التحكم عن `zizoboos`:
```bash
npx wrangler secret put ADMIN_USERNAME
```

---

## 5. التحقق من الأنواع والنشر
```bash
npm run typecheck:worker
npm run deploy:worker
```

---

## 6. آلية عمل الحذف التلقائي بعد 72 ساعة
1. عند نجاح توليد الصوت في `POST /api/tts`، يُحفظ الملف في R2 تحت المسار `users/{user_id}/{filename}` ويُسجل في D1 مع `expires_at = created_at + 72 hours`.
2. في `POST /api/user-history` و`GET /api/audio` و`GET /api/download`، يتم التحقق من أن `is_deleted = 0` و`expires_at > now`، ولا يتم إرجاع أو تشغيل أي ملف منتهي الصلاحية.
3. كل 15 دقيقة، يعمل Cron Trigger (`scheduled` في `src/worker.ts`) ويستدعي `cleanupExpiredRecordings(env)` لحذف الملفات المنتهية فعلياً من R2 (`env.R2_BUCKET.delete(r2Key)`) وتحديث D1 (`is_deleted = 1, deleted_at = ...`).
4. إذا فشل حذف أي ملف، يتم زيادة `delete_attempts` وتسجيل الخطأ في `last_delete_error` وإعادة المحاولة تلقائياً في الدورة التالية، مع إرسال تنبيه إلى لوحة الإدارة بعد 3 محاولات فاشلة.
