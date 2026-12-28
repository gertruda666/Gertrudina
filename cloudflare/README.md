# Gertruda Cloudflare Sync (optional, free tier)

This folder is an **optional** backend. Gertruda works fully without it (local-only mode).

## What it provides
- Per-user account (email + password).
- Session token (30 days).
- Sync of the Gertruda state (memory, chats, settings) to Cloudflare D1.
- Per-user isolation; no access without a valid session.

## Free tier (as of 2026-12-27)
- Cloudflare Workers Free: 100,000 requests/day.
- D1 Free: 5 GB storage, 5 million reads/day, 100,000 writes/day.
- No credit card required for Free tier.
- Registration and management possible from iPhone via Cloudflare dashboard or Wrangler in a terminal app.

## Deploy from iPhone (minimal steps)
1. Create a free Cloudflare account (dashboard.cloudflare.com) — no card.
2. Install Wrangler: `npm install -g wrangler` (in a terminal app) or use the dashboard's "Workers" → "Create".
3. `wrangler login`
4. `wrangler d1 create gertruda` — copy the returned `database_id` into `wrangler.toml`.
5. `wrangler d1 migrations apply gertruda --remote`
6. `wrangler secret put JWT_SECRET` (any long random string; generated locally).
7. `wrangler deploy`
8. In Gertruda Settings → Provider/Server, paste the Worker URL (e.g. `https://gertruda-sync.<account>.workers.dev`).

## Local test (no deploy)
- `wrangler dev` runs locally with a local D1. No account needed for dev.
- Test endpoints with curl/Postman.

## Security notes
- Passwords hashed with PBKDF2 (100k iterations, SHA-256) with per-user salt.
- Session tokens are random 256-bit, stored in D1, expire in 30 days.
- All user data is scoped by `user_id` from the session; unauthenticated requests get 401.
- No API keys are stored server-side; LLM calls stay client-side or via the existing proxies.
- KV is NOT used as the source of truth; D1 is authoritative.
EOF
echo done