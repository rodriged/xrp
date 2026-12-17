# XRP-091A | Ideal on Render Free

Apply after XRP-090 in /data/ngn/git/xrp. This preview creates a new temporary SQLite directory on every process start. Sleep, restarts and redeploys can erase the entire rehearsal. Browser storage may survive. Use clean browser profiles and synthetic orders only. Never use live customer details, payment credentials or real PINs. The shared preview password is for trusted testers only.

## Install on Ubuntu

Start with XRP-090 committed and a clean working tree. Adjust the download path if needed.

    cd /data/ngn/git/xrp
    git status --short
    git switch -c XRP-091A-render-free
    git apply --check ~/Downloads/XRP-091A-render-free.patch
    git apply ~/Downloads/XRP-091A-render-free.patch
    node --test server/tests/*.test.cjs

Use Node 24 with server dependencies installed. On a fresh development checkout install them with (cd server && npm ci). Leave running PM2 services alone. Review tracked files and history for secrets, .env files, real data and private assets before publishing. Use a private repository and verify origin points to xrp.

    git add render.yaml server/preview.cjs server/server.js server/tests/xrp091a.test.cjs docs/XRP-091A.md
    git diff --cached --check
    git diff --cached --stat
    git commit -m "XRP-091A Add gated Ideal preview on Render Free"
    git tag XRP-091A
    git push -u origin XRP-091A-render-free

## Create the preview

1. In the Render dashboard choose New → Blueprint. Connect the private xrp repository. Select XRP-091A-render-free and the root render.yaml. Keep the repository root as the build context so public/ is available. If the service name is taken, change name in the YAML and push again.
2. Generate two independent secrets locally. Run openssl rand -hex 24 twice. Save the outputs privately. Each must have 48 lowercase hex characters.
3. Enter XRP_PREVIEW_PASSWORD using the first output, XRP_KITCHEN_KEY using the second, and POS_MANAGER_PIN using a separate 4–8 digit test PIN. Enter raw values without quotes or prefixes. Do not add SYNC_VENUES, DATA_DIR, PORT, .env files or production secrets. The launcher sets ideal and constructs the sync settings. Render supplies PORT.
4. Confirm one Free web service, no attached disk, no paid resources. Cancel if the review differs. Apply the Blueprint. Use manual deploys for later application changes. Review Blueprint configuration changes separately.
5. Build runs cd server && npm ci --omit=dev. Startup runs cd server && node preview.cjs. The standard server.js entry point is blocked on Render for this release. Local PM2 startup remains unchanged.

## Acceptance checks

- Open the assigned HTTPS URL at /readyz. Expect ok true, venue ideal and mode staging. This endpoint is public. A cold service may take a minute to respond.
- Visit / in a private browser. The password form returns HTTP 401 until you sign in. Confirm a wrong password fails. Enter XRP_PREVIEW_PASSWORD on each test device. The Secure cookie requires HTTPS. A restart invalidates it.
- At /pos.html use POS_MANAGER_PIN. At /kitchen.html?setup=1 use XRP_KITCHEN_KEY when prompted. At /qr.html inspect the generated destination before scanning. Use only the preview hostname. On a phone test /kiosk.html with pay at counter. Check the same test order appears once in the kitchen and verify its status in POS. Record any mismatch. Never scan a production QR for this rehearsal.
- Restart the preview manually. Verify a fresh sign-in is required and earlier server orders are absent using a clean browser. If a page appears stale, clear site data and sign in again.
- Free instances sleep after inactivity. No backup, availability, payment processing or production readiness is implied. Stop testing by suspending the preview in Render. Rotate credentials and restart if shared accidentally.

## Rollback

Suspend the Render service first and disable Blueprint syncing before reverting. Removing YAML alone may leave resources running. For an uncommitted patch run git apply -R --check followed by git apply -R with the original patch path. For a committed patch use git revert XRP-091A on the branch and push the revert. Do not deploy the earlier unprotected server to the public URL.

Render references: https://render.com/docs/blueprint-spec and https://render.com/docs/free
