# XRP-100D | Staging HTTP protections

Apply once after XRP-100C-1. Test on a disposable Ideal preview with synthetic orders. Keep production locked. No new package, environment setting or Blueprint is required.

## Install

    cd /data/ngn/git/xrp
    git branch --show-current
    git status --short
    git apply --check ~/Downloads/XRP-100D.patch
    git apply ~/Downloads/XRP-100D.patch
    node --test --test-concurrency=1 server/tests/*.test.cjs

Use a clean XRP-100-production-security checkout with Node 24 and the existing server dependencies installed. Expect 32 passes on the supplied baseline. The security headers use hashes of inline script bodies read at startup. All seven shipped HTML pages must be present. Restart after changes to inline scripts. Avoid HTML rewriting at the proxy.

    git add public/ideal-sync.js public/kiosk.html server/http-security.cjs server/server.js server/tests/xrp100c.test.cjs server/tests/xrp100d.test.cjs docs/XRP-100D.md
    git diff --cached --check
    git diff --cached --stat
    git commit -m "XRP-100D Guard staging requests and move staff stream key to a header"

When ready to deploy, push the branch linked to your test instance. Keep the existing preview credentials and guest mode. Deploy client and server together. Reload every open kitchen and customer tab. Redeployment resets temporary orders, users and sessions.

## Changes and boundaries

- Staging checks browser Origin and Fetch Metadata on writes. Render expects an HTTPS origin matching the Host header. Requests without these browser headers still require the existing endpoint permissions. The preview login retains its separate form parser.
- Staging API bodies with content must use application/json. The existing 100 KB JSON cap is explicit. Compressed requests, invalid JSON, excessive nesting and invalid object keys are rejected. This is structural validation. Business rules, prices and provider reconciliation remain separate work.
- Staging restricts framing, scripts, connections and forms. Inline styles remain available for the existing UI. Staging omits the live Stripe script. Browser payment interfaces and camera access are disabled in staging. Voice input is allowed on the same origin if permitted by the browser. Local deployments keep existing payment loading and CORS behavior.
- All environments suppress X-Powered-By and add nosniff and no-referrer. Local deployments do not get the staging-only CSP, rate policy or origin restrictions.
- The staff event stream uses fetch and x-sync-key. Staging rejects sync URLs containing key. Older local setup URLs remain supported for compatibility. Guest live events and active order checks continue. Browsers without stream support use the existing periodic fallback. Use setup=1 to enter a staff key privately if needed.
- Per-process fixed windows limit preview and POS sign-ins separately to 30 requests each per observed IP per minute. The eight-failure PIN cooldown remains. Other writes share 600 requests per observed IP per minute, with 60 guest writes per guest session. The earlier guest sync limit of 60 requests per observed IP per minute still applies. Shared proxies can group customers. Do not change TRUST_PROXY without checking your actual forwarding chain. Status reads and readiness checks are outside the new write counters. These controls are not distributed rate limits.

## Acceptance checklist

    BASE=https://xrp-ideal-preview.onrender.com
    curl -sSI "$BASE/readyz"
    curl -sSI "$BASE/kiosk.html"
    curl -sSI "$BASE/pos.html"

Confirm the CSP, X-Frame-Options, X-Content-Type-Options and Referrer-Policy headers. Expect readiness 200, unauthenticated POS 401 and kiosk 200 only in demo mode.

1. Open the kitchen and log in with your test cashier PIN. Check the Network panel for /sync/ideal/events. A streaming request may remain pending. Its URL should contain no key. Do not share raw request headers or cookies.
2. Use phone A to submit a counter order. Mark it Preparing and Ready. Verify the confirmation screen updates and phone B cannot see it. Test cash recording and manager undo.
3. Check QR generation, menu video playback, printing, staff login and browser console CSP messages. Test the restaurant hostname separately if applicable.
4. HTTP 403 origin_denied indicates a mismatched browser origin or proxy host. HTTP 415 requires checking the request content type and encoding. HTTP 429 includes a Retry-After value in seconds. Avoid repeated retries while throttled.

## Rollback

Before staging the files, run git apply -R --check ~/Downloads/XRP-100D.patch then git apply -R ~/Downloads/XRP-100D.patch. After committing, revert the specific commit with git revert. Reload all screens. Rollback restores the prior staff event URL behavior.
