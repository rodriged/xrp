# XRP-100C | Guest and staff access for the Ideal preview

Apply to XRP-100B-1 on the security branch. This change targets the Render preview started with node preview.cjs. The normal server.js entry point and PM2 deployments do not gain this guest access policy. Production remains locked.

## Choose how much to share

In Render, open xrp-ideal-preview → Environment. Set XRP_GUEST_ACCESS to one lowercase value below. Keep the existing credentials and start command. A restart resets all temporary orders, accounts and sessions.

| Value | Unauthenticated access |
| --- | --- |
| private or unset | Readiness and preview sign-in only |
| media | Also allows GET and HEAD for bundled Ideal images and video |
| demo | Also allows the phone menu, selected menu APIs, and temporary guest sessions that can submit synthetic counter orders, service calls and waitlist entries |

Start with media to check uploads. Anyone who knows a media URL can download it. Review the files in public/venues/ideal before switching. Matching filenames have a single extension and use letters, digits, underscores or hyphens. Supported extensions include JPG, JPEG, PNG, WebP, MP4 and WebM.

Use demo only on a disposable test instance. Anyone with the link can create test tickets. Do not connect the demo to a real kitchen, real payment accounts or a live restaurant. Use fake details. Standard contact fields are stripped from guest orders and waitlist submissions. This is not a complete filter for arbitrary customer text. Pricing, checkout acknowledgment and real table authorization still need production work.

## Apply on Ubuntu

    cd /data/ngn/git/xrp
    git branch --show-current
    git status --short
    git apply --check ~/Downloads/XRP-100C.patch
    git apply ~/Downloads/XRP-100C.patch
    node --test --test-concurrency=1 server/tests/*.test.cjs

Use Node 24 with dependencies installed. Expect 25 tests with the supplied media. The new tests use the actual 3.jpg and match-hojicha-split.mp4 files. Review the diff and commit only these files.

    git add public/kiosk.html public/venue.js server/guest.cjs server/preview.cjs server/server.js server/sync.js server/tests/xrp100c.test.cjs docs/XRP-100C.md
    git diff --cached --check
    git diff --cached --stat
    git commit -m "XRP-100C Separate guest demo and staff preview access"

Push only when ready to update the linked Render branch. No new Blueprint is needed. Leave XRP_MODE unset.

## Verify on Render

    BASE=https://xrp-ideal-preview.onrender.com
    curl -sSI "$BASE/venues/ideal/3.jpg"
    curl -sS -D - -o /dev/null -r 0-15 "$BASE/venues/ideal/match-hojicha-split.mp4"
    curl -sSI "$BASE/kiosk.html"
    curl -sSI "$BASE/pos.html"

Expect 200 and 206 for the first two in media or demo. In private they require sign-in. The customer page opens without a password only in demo. POS must return 401 without a preview session. In demo the root redirects to /kiosk.html. Staff should open /home.html, /pos.html, /qr.html or /kitchen.html directly and use the existing preview credentials. Employee PIN and kitchen sync permissions continue to apply.

Use two separate browser profiles or phones. Tabs in the same browser share a guest cookie. Place a test pay-at-counter order on A. Check the ticket appears on KDS and stays invisible to B. Mark it ready and confirm A receives the update. Repeat with a service call. Verify cashier collection and manager undo. Guest updates use the existing browser sync queue. Check the POS before assuming an order arrived.

Guest sessions last two hours. Reload the menu after expiry or a deployment. A new session cannot recover previous ticket status. Browser storage is namespaced per guest session, not erased from the device. Clear site data between demonstrations on shared devices. Staff and guests should use separate browser profiles.

## Disable or revert

Set XRP_GUEST_ACCESS=private and redeploy to close anonymous access. Verify the kiosk and image URLs return 401 without cookies. For an unstaged patch use git apply -R --check ~/Downloads/XRP-100C.patch followed by git apply -R ~/Downloads/XRP-100C.patch. After committing, revert the specific commit with git revert. No database migration is needed.
