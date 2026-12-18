# XRP-100B | Staff access and session controls

Base: uploaded 6978b37 plus XRP-100A. This update changes POS permissions and adds a SQLite pos_profiles table. It does not unlock production. Use the temporary Render preview or a disposable test database first. Preserve a verified SQLite backup before applying to any persistent database.

## Install and test

On XRP-100-production-security with XRP-100A committed and a clean tree, run from Ubuntu with Node 24 and server dependencies installed.

    cd /data/ngn/git/xrp
    git status --short
    git apply --check ~/Downloads/XRP-100B.patch
    git apply ~/Downloads/XRP-100B.patch
    node --test server/tests/*.test.cjs

Expect 19 passes on this baseline. The new tests use synthetic accounts. The delivery test explicitly enables driver routes in an isolated fixture because Render staging disables delivery.

## Access model

| Account | Access |
| --- | --- |
| Manager | Existing administration, approval and operational routes |
| Owner | Optional manager designation protecting manager account creation and edits. Other management powers stay unchanged. |
| Cashier | Existing checkout, delegated permissions and approval rules |
| Waiter | Menu, inventory view, all tabs including order details, create/edit tabs, add/edit unsent items and send tickets. No payment, refund, discount, void, force-stock override, staff admin or report routes. |
| Kitchen | Kitchen sign-in, menu and own enabled time-clock routes. No POS tab, payment or management access. |
| Driver | Existing delivery routes, own identity and logout when delivery is enabled |

Kitchen and waiter accounts can use their own clock and entries when employees are enabled. The POS Staff selector creates the new roles. Changing a role requires a separate account. Deactivate the old account and use a distinct PIN. The employee permissions editor cannot expand the restricted POS route list.

By default managers retain existing administrative rights. To reserve manager creation and edits for one manager, verify the active manager numeric ID in the correct venue database before setting POS_OWNER_ID in that service's environment. For a new temporary preview the initial manager is ID 1. A missing or inactive configured manager prevents POS startup. The owner cannot be deactivated while designated. Owner status does not restrict all financial or profile settings. Never infer a production owner from a name or an unverified ID.

## Sessions and validation

- PIN resets, deactivation and account edits revoke that account's tokens on the current process. Reactivation requires a fresh unused PIN. Login and manager approvals share a five-minute IP cooldown after eight failures within five minutes. A shared proxy address can affect multiple users.
- Server sessions expire after 30 minutes without authenticated requests or 12 hours total. Background requests count. The existing POS screen signs out after approximately 10 minutes without user input.
- The staging kitchen page requires a fresh PIN on reload. A device sync key remains separate. Revoking a POS session does not revoke that key or end an already-open KDS screen. Device authorization, MFA and per-account throttling remain future work. Do not expose the staging service for live transactions.

## Manual checks on Render

Keep the existing preview command and secrets. No new Blueprint is required. Confirm Render deploys the commit containing this patch. Restarting the preview resets test users and orders.

1. Sign in as manager and add waiter, kitchen and cashier users with unique synthetic PINs.
2. As waiter, open a table and send a dish. Check the kitchen receives it and the waiter cannot collect payment. Verify a cashier can complete the counter sale.
3. On a second browser, reset the cashier PIN from the manager account. The old session should return to login on its next authenticated request. Verify the new PIN works.
4. Disable a test user. Confirm reactivation prompts for a new PIN. Check the kitchen page accepts kitchen staff and denies waiters.
5. If owner protection is enabled, verify a second manager cannot reset the owner's PIN or add managers.

## Commit and rollback

    git add server/access.cjs server/pos.js server/delivery.js server/employees.js server/tests/xrp100b.test.cjs public/pos.html public/kitchen.html docs/XRP-100B.md
    git diff --cached --check
    git diff --cached --stat
    git commit -m "XRP-100B Restrict staff roles and revoke stale sessions"

Before staging, reverse with git apply -R --check ~/Downloads/XRP-100B.patch and then git apply -R ~/Downloads/XRP-100B.patch. After commit use git revert with the specific hash. Code rollback leaves the extra table. Older code sees restricted rows as cashiers but cannot authenticate their new PIN hashes. Do not reset those accounts on old code. For persistent rehearsals restore the pre-update backup or deactivate restricted accounts before downgrade.
