# XRP-100A · Startup safeguards

Baseline 6978b37 on XRP-100-production-security. The upload has XRP-091A and does not contain stage-media.cjs from the separate 091A-1 fix. No media or menu changes are included.

## Mode selection

- Local Ubuntu and PM2 use server.js with no XRP_MODE or XRP_MODE=local. Set mode in the process environment. The default .env remains optional. An explicitly selected ENV_FILE must load. Soreal can use ENV_FILE=.env.soreal. If PM2 sets NODE_ENV=production for runtime optimization, explicitly set XRP_MODE=local in its process configuration for local testing. Local mode retains existing provider behavior. Keep real credentials out of tests.
- If STATIC_DIR is configured locally it must resolve to the repository public directory. Settings, private data and database locations must remain outside that directory. Keep all secrets, symlinks to private files and backups out of public.
- Direct staging uses XRP_MODE=staging, existing cloud.js validation and isolated storage. Keep it on a trusted network. Direct staging has no preview login. Unset DEBUG and NODE_DEBUG as well as external payment and messaging secrets.
- Render Free continues with cd server && node preview.cjs. Keep NODE_ENV=production and the existing three preview settings. The launcher selects staging. Leave XRP_MODE and XRP_FREE_PREVIEW unset in the dashboard. Access still requires the preview password except /readyz. Restarting resets the test data.
- XRP_MODE=production is deliberately locked. It already failed in the original version. This patch also prevents silent fallback through local settings or a standalone NODE_ENV=production. No live sales are authorized by these checks.

## Verify and revert

Run from the repository root with Node 24 and server dependencies installed. Use a clean development checkout. Keep uncommitted local work separate.

    git status --short
    git apply --check ~/Downloads/XRP-100A.patch
    git apply ~/Downloads/XRP-100A.patch
    node --test server/tests/*.test.cjs

Expected on this baseline is 12 passes. Verify local startup only with synthetic settings. Check the preview password prompt, /readyz and POS login after any staging deployment. The kiosk reads the POS-enabled flag from /health for staff login, so the response shape is preserved.

    git add server/server.js server/pos.js server/preview.cjs server/startup.cjs server/tests/xrp091a.test.cjs server/tests/xrp100a.test.cjs docs/XRP-100A.md
    git diff --cached --check
    git diff --cached --stat
    git commit -m "XRP-100A Validate launch modes and protect preview configuration"

Before staging the files, reverse with git apply -R --check ~/Downloads/XRP-100A.patch followed by git apply -R ~/Downloads/XRP-100A.patch. After committing use git revert with the specific commit hash. Keep the existing preview branch separate until testing is complete.

## Remaining work

The checks cover startup and selected startup log messages. They do not audit every runtime error, redact third-party logs, disable local demo logic, secure direct staging for public access, or provide production authorization. Next review role checks on staff and kitchen endpoints, then server-side order authority, payment verification, tenant separation, durable storage and recovery.

For future source reviews use git archive --format=tar.gz -o /tmp/xrp-source.tgz HEAD after reviewing the tracked file list. This avoids including untracked local settings, working databases and Git history.
