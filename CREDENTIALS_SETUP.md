# ============================================================================
#  CREDENTIALS SETUP GUIDE — Google Service Account for Render.com
# ============================================================================
#
#  Your server.ts ALREADY supports THREE loading methods, tried in order:
#
#  ┌─────────────────────────────────────────────────────────────────────┐
#  │  PRIORITY 1 (RECOMMENDED): Environment Variable                     │
#  │  GOOGLE_CREDENTIALS_JSON = { entire JSON as a single string }       │
#  │  → Set in Render Dashboard → Environment → "Add Environment Variable"│
#  │  → This is the MOST secure method. Nothing touches the filesystem.  │
#  └─────────────────────────────────────────────────────────────────────┘
#
#  ┌─────────────────────────────────────────────────────────────────────┐
#  │  PRIORITY 2: Render Secret File                                     │
#  │  Render Dashboard → Environment → "Add Secret File"                 │
#  │  → Filename: /etc/secrets/credentials.json                         │
#  │  → Then set env var: GOOGLE_CREDENTIALS_PATH=/etc/secrets/credentials.json │
#  └─────────────────────────────────────────────────────────────────────┘
#
#  ┌─────────────────────────────────────────────────────────────────────┐
#  │  PRIORITY 3: Local Development                                      │
#  │  Place the real credentials.json in the project root (gitignored)   │
#  │  → server.ts reads it automatically if the env vars are absent      │
#  │  → NEVER commit credentials.json to git! (.gitignore blocks it)    │
#  └─────────────────────────────────────────────────────────────────────┘
#
# ============================================================================
#  HOW TO SET UP ON RENDER (Method 1 — Recommended)
# ============================================================================
#
#  1. Open your service on Render.com
#  2. Go to: Environment → "Add Environment Variable"
#  3. Key:   GOOGLE_CREDENTIALS_JSON
#  4. Value: Paste your ENTIRE credentials JSON (the whole thing)
#
#     IMPORTANT: The JSON must be valid. Render preserves newlines inside
#     the \n escape sequences within the private_key field automatically.
#
#     Example value format (single line, minified JSON is fine):
#     {"type":"service_account","project_id":"my-project",...}
#
#  5. Save Changes → Render will auto-redeploy
#
#  Also set these required application secrets in Render. Generate unique,
#  random values of at least 32 characters for COOKIE_SECRET and
#  MEDIA_SIGNING_SECRET. Set CLERK_SECRET_KEY from your Clerk dashboard.
#  Without these values production startup stops instead of running with
#  insecure defaults.
#
# ============================================================================
#  HOW THE LOADER WORKS IN server.ts
# ============================================================================
#
#  The Google Sheets client (getSheetsClient function) checks in this order:
#
#    1. Does process.env.GOOGLE_CREDENTIALS_JSON exist?
#       → YES: Parse it as JSON and authenticate with it.
#    2. Does the file at GOOGLE_CREDENTIALS_PATH (default: credentials.json)
#       exist on disk?
#       → YES: Read and authenticate with the file contents.
#    3. Neither found?
#       → Credit-backed generation fails closed with HTTP 503. The server
#         does not grant default credits when Google Sheets is unavailable.
#
# ============================================================================
#  SECURITY CHECKLIST
# ============================================================================
#
#  ✅ credentials.json is in .gitignore (never committed to git)
#  ✅ credentials.json is in .dockerignore (never sent into Docker build context)
#  ✅ Real key is loaded via env var at RUNTIME on Render (not in code)
#  ✅ credentials.json.example contains ONLY placeholder values
#  ✅ Production requires Clerk, cookie-signing, and media-signing secrets
#  ✅ Google Sheets failure blocks generation instead of granting free credits
#
#  Note: Render's container filesystem is temporary. Attach a persistent disk
#  and set STORAGE_BASE_DIR to its mount path to retain generated audio across
#  restarts and deployments.
#
#  ⚠️  If you have EVER shared your private key (in chat, email, screenshots),
#      regenerate it immediately in Google Cloud Console:
#      → IAM & Admin → Service Accounts → Your account → Keys → Add Key
#      → This invalidates the old key instantly.
#
# ============================================================================
