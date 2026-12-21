# XRP-100E • POS audit trail

Apply after XRP-100D. Use Node 24 and the existing server dependencies. No new environment variables, Blueprint or package installs are needed on a working checkout.

```bash
cd /data/ngn/git/xrp
git status --short
git apply --check ~/Downloads/XRP-100E.patch && git apply ~/Downloads/XRP-100E.patch
node --test --test-concurrency=1 server/tests/*.test.cjs
```

Restart the preview and reload POS. Sign in as manager and select **Audit**. Choose a local date, employee and event. Refresh returns to the newest matching page. Older events shows up to 50 more. CSV exports only the displayed page with UTC timestamps and integer cents. Keep exports private.

## Verify on preview

1. As cashier, open a test tab and request a discount. Enter one incorrect manager PIN, then approve using a separate manager account. Sign out.
2. As manager, check approval_failed, discount and logout. Confirm the employee and approving manager IDs. A delegated employee can be their own approver.
3. Collect a test kitchen payment and undo it where permitted. Look for kitchen_collect and kitchen_uncollect. Match the tab ID. A reversal may lack the original amount.
4. As cashier with reports permission, confirm Audit is hidden. The API also checks the manager role. Confirm the customer Ready update still works on the phone.

## Scope

The existing SQLite audit table gains a timestamp index. The read-only view uses current staff names with IDs. Unassigned includes system events and legacy records without employee IDs. It cannot reconstruct missing attribution. Event codes stay in English. This is an activity log, not a settlement report. Never sum payment events as revenue.

The endpoint omits raw details, reasons, IPs and payment references. Older underlying records are unchanged. New card errors omit the provider message in the audit event. Explicit logout and rejected manager PIN attempts are logged. Session expiry is separate. No tamper protection, external archive or retention policy is added. Render preview resets the database on restart.

## Commit or roll back

```bash
git add docs/XRP-100E.md public/pos.html server/audit.cjs server/pos.js server/tests/xrp100b.test.cjs
git diff --cached --stat
git commit -m "XRP-100E Manager audit trail and filtered CSV export"
```

Before staging, reverse using git apply -R --check ~/Downloads/XRP-100E.patch followed by git apply -R ~/Downloads/XRP-100E.patch. After commit use git revert on that commit. Restart and reload. The index and recorded events remain in persistent databases.
