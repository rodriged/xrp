/* ══════════════════════════════════════════════════════
   Ideal Café — invoices (part of the POS; off unless INVOICES=on)
   ──────────────────────────────────────────────────────
   • An invoice starts as a DRAFT (editable, no number). Issuing it gives it the next number
     (PREFIX-YYYY-0001, one running count per year) and locks it: after that only payments
     and voiding can change it, so what the customer received stays what the books say.
   • Integer cents. Tax: the same round-half-up rule as the POS, on the taxable lines after the
     discount (the discount is shared out across the taxable and non-taxable lines in proportion).
   • Payments are recorded by staff (cash, card taken on another terminal, check, transfer, other).
     The invoice becomes PAID when the payments reach the total. There is no online payment link.
   • "Overdue" is worked out from the due date, not stored.
   ══════════════════════════════════════════════════════ */

const METHODS = ['cash', 'card', 'check', 'transfer', 'other'];
const MAX_LINES = 60;

function setupInvoices({ db, router, wrap, needManager, str, intIn, bad, HttpError, audit, taxOf, cfg, MENU_BY_ID }) {
  const q = sql => db.prepare(sql);
  const now = () => Date.now();
  db.exec(`
    CREATE TABLE IF NOT EXISTS invoices(
      id INTEGER PRIMARY KEY, number TEXT UNIQUE, year INTEGER, seq INTEGER,
      status TEXT NOT NULL CHECK(status IN ('draft','sent','paid','void')),
      customer_name TEXT NOT NULL, customer_email TEXT, customer_phone TEXT, customer_address TEXT, customer_tax_id TEXT,
      issue_date TEXT, due_date TEXT, notes TEXT, tax_exempt INTEGER NOT NULL DEFAULT 0, discount_cents INTEGER NOT NULL DEFAULT 0,
      subtotal_cents INTEGER NOT NULL DEFAULT 0, tax_cents INTEGER NOT NULL DEFAULT 0, total_cents INTEGER NOT NULL DEFAULT 0,
      void_reason TEXT, created_by INTEGER, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL, issued_at INTEGER, paid_at INTEGER, voided_at INTEGER);
    CREATE TABLE IF NOT EXISTS invoice_items(
      id INTEGER PRIMARY KEY, invoice_id INTEGER NOT NULL REFERENCES invoices(id) ON DELETE CASCADE,
      pos INTEGER NOT NULL, description TEXT NOT NULL, qty INTEGER NOT NULL, unit_cents INTEGER NOT NULL, taxable INTEGER NOT NULL DEFAULT 1);
    CREATE TABLE IF NOT EXISTS invoice_payments(
      id INTEGER PRIMARY KEY, invoice_id INTEGER NOT NULL REFERENCES invoices(id) ON DELETE CASCADE,
      amount_cents INTEGER NOT NULL, method TEXT NOT NULL, reference TEXT, paid_on TEXT NOT NULL, created_by INTEGER, created_at INTEGER NOT NULL);
    CREATE INDEX IF NOT EXISTS idx_inv_items ON invoice_items(invoice_id);
    CREATE INDEX IF NOT EXISTS idx_inv_pay ON invoice_payments(invoice_id);
  `);

  const today = () => { const d = new Date(); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); };
  const isDate = s => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(s + 'T00:00:00Z')) && new Date(s + 'T00:00:00Z').toISOString().slice(0, 10) === s;
  const addDays = (s, n) => { const d = new Date(s + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };

  /** Totals from lines. Pure, so the same numbers come out every time the invoice is shown. */
  function compute(items, discount, taxExempt) {
    const sub = items.reduce((s, i) => s + i.qty * i.unit_cents, 0);
    const taxableSub = items.reduce((s, i) => s + (i.taxable ? i.qty * i.unit_cents : 0), 0);
    const disc = Math.min(discount, sub);
    const taxableAfter = sub > 0 ? taxableSub - Math.round(disc * taxableSub / sub) : 0;
    const tax = taxExempt ? 0 : taxOf(Math.max(0, taxableAfter));
    return { subtotal: sub, discount: disc, tax, total: sub - disc + tax };
  }

  function load(id) {
    const inv = q('SELECT * FROM invoices WHERE id=?').get(id);
    if (!inv) throw new HttpError(404, 'inv_not_found', 'Invoice not found.');
    return inv;
  }
  function view(inv, full) {
    const items = q('SELECT description,qty,unit_cents,taxable FROM invoice_items WHERE invoice_id=? ORDER BY pos').all(inv.id);
    const pays = q('SELECT id,amount_cents,method,reference,paid_on,created_at FROM invoice_payments WHERE invoice_id=? ORDER BY id').all(inv.id);
    const paid = pays.reduce((s, p) => s + p.amount_cents, 0);
    const totals = inv.status === 'draft' ? compute(items, inv.discount_cents, !!inv.tax_exempt)
      : { subtotal: inv.subtotal_cents, discount: inv.discount_cents, tax: inv.tax_cents, total: inv.total_cents };   // frozen when issued
    const balance = inv.status === 'void' ? 0 : totals.total - paid;
    const overdue = inv.status === 'sent' && balance > 0 && !!inv.due_date && inv.due_date < today();
    const o = {
      id: inv.id, number: inv.number, status: inv.status, overdue, customer: { name: inv.customer_name, email: inv.customer_email || '', phone: inv.customer_phone || '', address: inv.customer_address || '', taxId: inv.customer_tax_id || '' },
      issueDate: inv.issue_date, dueDate: inv.due_date, notes: inv.notes || '', taxExempt: !!inv.tax_exempt, totals, paidCents: paid, balanceCents: balance,
      voidReason: inv.void_reason || '', createdAt: inv.created_at, issuedAt: inv.issued_at, paidAt: inv.paid_at,
    };
    if (full) { o.items = items.map(i => ({ ...i, taxable: !!i.taxable })); o.payments = pays; o.business = cfg.business; o.paymentInstructions = cfg.paymentInstructions; o.footer = cfg.footer; }
    return o;
  }

  /** Check and clean what the page sent. Throws a clear error for anything unusable. */
  function clean(b) {
    const name = str(b.customer_name, 80);
    if (!name) throw bad('inv_name_required', 'Enter the customer name.');
    const email = str(b.customer_email, 120);
    if (email && !/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(email)) throw bad('inv_bad_email', 'That email address does not look right.');
    const rawItems = Array.isArray(b.items) ? b.items : [];
    if (rawItems.length > MAX_LINES) throw bad('inv_too_many_lines', `An invoice can have up to ${MAX_LINES} lines.`);
    const items = rawItems.map(i => {
      const description = str(i && i.description, 160);
      if (!description) throw bad('inv_line_description', 'Every line needs a description.');
      return { description, qty: intIn(i.qty, 1, 9999, 'inv_line_qty'), unit_cents: intIn(i.unit_cents, 0, 10_000_000, 'inv_line_price'), taxable: i.taxable === false ? 0 : 1 };
    });
    const sub = items.reduce((s, i) => s + i.qty * i.unit_cents, 0);
    if (sub > 100_000_000) throw bad('inv_too_big', 'That invoice is too large.');
    const discount = b.discount_cents === undefined || b.discount_cents === null ? 0 : intIn(b.discount_cents, 0, 100_000_000, 'inv_discount');
    if (discount > sub) throw bad('inv_discount_too_big', 'The discount cannot be more than the subtotal.');
    let issue = null, due = null;
    if (b.issue_date) { if (!isDate(b.issue_date)) throw bad('inv_bad_date', 'Dates look like 2026-11-30.'); issue = b.issue_date; }
    if (b.due_date) { if (!isDate(b.due_date)) throw bad('inv_bad_date', 'Dates look like 2026-11-30.'); due = b.due_date; }
    if (issue && due && due < issue) throw bad('inv_due_before_issue', 'The due date is before the issue date.');
    return { name, email, phone: str(b.customer_phone, 40), address: str(b.customer_address, 300), taxId: str(b.customer_tax_id, 40), items, discount, issue, due, notes: str(b.notes, 1000), taxExempt: b.tax_exempt ? 1 : 0 };
  }
  function putItems(id, items) {
    q('DELETE FROM invoice_items WHERE invoice_id=?').run(id);
    const ins = q('INSERT INTO invoice_items(invoice_id,pos,description,qty,unit_cents,taxable) VALUES(?,?,?,?,?,?)');
    items.forEach((i, n) => ins.run(id, n, i.description, i.qty, i.unit_cents, i.taxable));
  }
  const tx = fn => { db.exec('BEGIN'); try { const r = fn(); db.exec('COMMIT'); return r; } catch (e) { db.exec('ROLLBACK'); throw e; } };

  router.get('/invoices/config', (req, res) => res.json({ business: cfg.business, termsDays: cfg.termsDays, prefix: cfg.prefix }));

  router.get('/invoices', wrap((req, res) => {
    const rows = q('SELECT * FROM invoices ORDER BY COALESCE(issued_at, created_at) DESC, id DESC LIMIT 500').all().map(r => view(r, false));
    const term = str(req.query.q, 60).toLowerCase();
    const st = str(req.query.status, 12);
    let out = rows;
    if (st === 'overdue') out = out.filter(r => r.overdue);
    else if (st === 'open') out = out.filter(r => r.status === 'sent');
    else if (['draft', 'paid', 'void', 'sent'].includes(st)) out = out.filter(r => r.status === st);
    if (term) out = out.filter(r => (r.number || '').toLowerCase().includes(term) || r.customer.name.toLowerCase().includes(term));
    res.json({ invoices: out, outstandingCents: rows.filter(r => r.status === 'sent').reduce((s, r) => s + r.balanceCents, 0), overdueCents: rows.filter(r => r.overdue).reduce((s, r) => s + r.balanceCents, 0) });
  }));

  router.post('/invoices', wrap((req, res) => {
    const c = clean(req.body || {}); const t = now();
    const id = tx(() => {
      const r = q(`INSERT INTO invoices(status,customer_name,customer_email,customer_phone,customer_address,customer_tax_id,issue_date,due_date,notes,tax_exempt,discount_cents,created_by,created_at,updated_at)
        VALUES('draft',?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(c.name, c.email, c.phone, c.address, c.taxId, c.issue, c.due, c.notes, c.taxExempt, c.discount, req.user.id, t, t);
      const id = Number(r.lastInsertRowid); putItems(id, c.items); return id;
    });
    audit(req.user.id, 'invoice_draft', { id });
    res.status(201).json({ invoice: view(load(id), true) });
  }));

  router.get('/invoices/:id', wrap((req, res) => res.json({ invoice: view(load(Number(req.params.id)), true) })));

  router.put('/invoices/:id', wrap((req, res) => {
    const inv = load(Number(req.params.id));
    if (inv.status !== 'draft') throw new HttpError(409, 'inv_locked', 'An issued invoice cannot be edited. Void it and make a new one.');
    const c = clean(req.body || {});
    tx(() => {
      q(`UPDATE invoices SET customer_name=?,customer_email=?,customer_phone=?,customer_address=?,customer_tax_id=?,issue_date=?,due_date=?,notes=?,tax_exempt=?,discount_cents=?,updated_at=? WHERE id=?`)
        .run(c.name, c.email, c.phone, c.address, c.taxId, c.issue, c.due, c.notes, c.taxExempt, c.discount, now(), inv.id);
      putItems(inv.id, c.items);
    });
    res.json({ invoice: view(load(inv.id), true) });
  }));

  router.delete('/invoices/:id', wrap((req, res) => {
    needManager(req); const inv = load(Number(req.params.id));
    if (inv.status !== 'draft') throw new HttpError(409, 'inv_locked', 'Only drafts can be deleted. Issued invoices are voided instead.');
    q('DELETE FROM invoices WHERE id=?').run(inv.id);
    audit(req.user.id, 'invoice_delete_draft', { id: inv.id });
    res.json({ ok: true });
  }));

  router.post('/invoices/:id/issue', wrap((req, res) => {
    const inv0 = load(Number(req.params.id));
    if (inv0.status !== 'draft') throw new HttpError(409, 'inv_locked', 'That invoice was already issued.');
    const items = q('SELECT qty,unit_cents,taxable FROM invoice_items WHERE invoice_id=?').all(inv0.id);
    if (!items.length) throw bad('inv_no_lines', 'Add at least one line before issuing.');
    const tot = compute(items, inv0.discount_cents, !!inv0.tax_exempt);
    if (tot.total <= 0) throw bad('inv_zero_total', 'An invoice needs a total above $0.00.');
    const issue = inv0.issue_date || today(), due = inv0.due_date || addDays(issue, cfg.termsDays);
    if (due < issue) throw bad('inv_due_before_issue', 'The due date is before the issue date.');
    const year = Number(issue.slice(0, 4));
    tx(() => {
      const seq = (q('SELECT COALESCE(MAX(seq),0) AS m FROM invoices WHERE year=?').get(year).m) + 1;
      const number = `${cfg.prefix}-${year}-${String(seq).padStart(4, '0')}`;
      q(`UPDATE invoices SET status='sent', number=?, year=?, seq=?, issue_date=?, due_date=?, subtotal_cents=?, tax_cents=?, total_cents=?, issued_at=?, updated_at=? WHERE id=? AND status='draft'`)
        .run(number, year, seq, issue, due, tot.subtotal, tot.tax, tot.total, now(), now(), inv0.id);
    });
    const inv = load(inv0.id);
    audit(req.user.id, 'invoice_issue', { id: inv.id, number: inv.number, total: inv.total_cents });
    res.json({ invoice: view(inv, true) });
  }));

  router.post('/invoices/:id/payments', wrap((req, res) => {
    const inv = load(Number(req.params.id)); const b = req.body || {};
    if (inv.status === 'draft') throw new HttpError(409, 'inv_not_issued', 'Issue the invoice before recording a payment.');
    if (inv.status === 'void') throw new HttpError(409, 'inv_void', 'That invoice is void.');
    const amount = intIn(b.amount_cents, 1, 100_000_000, 'inv_pay_amount');
    const method = METHODS.includes(b.method) ? b.method : null;
    if (!method) throw bad('inv_pay_method', 'Choose how it was paid.');
    const paidOn = b.paid_on ? (isDate(b.paid_on) ? b.paid_on : (() => { throw bad('inv_bad_date', 'Dates look like 2026-11-30.'); })()) : today();
    const result = tx(() => {
      const paid = q('SELECT COALESCE(SUM(amount_cents),0) AS s FROM invoice_payments WHERE invoice_id=?').get(inv.id).s;
      if (amount > inv.total_cents - paid) throw new HttpError(409, 'inv_overpay', 'That is more than the balance due.');
      q('INSERT INTO invoice_payments(invoice_id,amount_cents,method,reference,paid_on,created_by,created_at) VALUES(?,?,?,?,?,?,?)').run(inv.id, amount, method, str(b.reference, 80), paidOn, req.user.id, now());
      if (paid + amount === inv.total_cents) q("UPDATE invoices SET status='paid', paid_at=?, updated_at=? WHERE id=?").run(now(), now(), inv.id);
      return paid + amount;
    });
    audit(req.user.id, 'invoice_payment', { id: inv.id, number: inv.number, amount, method, paidTotal: result });
    res.status(201).json({ invoice: view(load(inv.id), true) });
  }));

  router.delete('/invoices/:id/payments/:pid', wrap((req, res) => {
    needManager(req); const inv = load(Number(req.params.id));
    const p = q('SELECT * FROM invoice_payments WHERE id=? AND invoice_id=?').get(Number(req.params.pid), inv.id);
    if (!p) throw new HttpError(404, 'inv_pay_not_found', 'Payment not found.');
    if (inv.status === 'void') throw new HttpError(409, 'inv_void', 'That invoice is void.');
    const reason = str(req.body && req.body.reason, 120) || str(req.query.reason, 120);
    if (!reason) throw bad('reason_required', 'Enter a reason.');
    tx(() => { q('DELETE FROM invoice_payments WHERE id=?').run(p.id); if (inv.status === 'paid') q("UPDATE invoices SET status='sent', paid_at=NULL, updated_at=? WHERE id=?").run(now(), inv.id); });
    audit(req.user.id, 'invoice_payment_removed', { id: inv.id, number: inv.number, amount: p.amount_cents, method: p.method, reason });
    res.json({ invoice: view(load(inv.id), true) });
  }));

  router.post('/invoices/:id/void', wrap((req, res) => {
    needManager(req); const inv = load(Number(req.params.id));
    if (inv.status === 'draft') throw new HttpError(409, 'inv_draft_delete', 'This is only a draft. Delete it instead.');
    if (inv.status === 'void') throw new HttpError(409, 'inv_void', 'That invoice is already void.');
    const reason = str(req.body && req.body.reason, 120);
    if (!reason) throw bad('reason_required', 'Enter a reason.');
    const paid = q('SELECT COALESCE(SUM(amount_cents),0) AS s FROM invoice_payments WHERE invoice_id=?').get(inv.id).s;
    if (paid > 0) throw new HttpError(409, 'inv_has_payments', 'This invoice has payments recorded. Refund the customer, then remove the payments (with a reason) before voiding.');
    q("UPDATE invoices SET status='void', void_reason=?, voided_at=?, updated_at=? WHERE id=?").run(reason, now(), now(), inv.id);
    audit(req.user.id, 'invoice_void', { id: inv.id, number: inv.number, reason });
    res.json({ invoice: view(load(inv.id), true) });
  }));

  /** What the daily report adds: money received on invoices in the range, and what is still owed. */
  return {
    reportSummary(from, to) {
      const fromD = new Date(from), toD = new Date(to - 1);
      const d = x => x.getFullYear() + '-' + String(x.getMonth() + 1).padStart(2, '0') + '-' + String(x.getDate()).padStart(2, '0');
      const a = d(fromD), z = d(toD);
      const rec = q('SELECT method, COALESCE(SUM(amount_cents),0) AS a, COUNT(*) AS n FROM invoice_payments p JOIN invoices i ON i.id=p.invoice_id WHERE i.status<>\'void\' AND p.paid_on>=? AND p.paid_on<=? GROUP BY method').all(a, z);
      const issued = q("SELECT COUNT(*) AS n, COALESCE(SUM(total_cents),0) AS a FROM invoices WHERE status IN ('sent','paid') AND issue_date>=? AND issue_date<=?").get(a, z);
      const outstanding = q('SELECT * FROM invoices WHERE status=\'sent\'').all().map(r => view(r, false));
      return {
        issued: issued.n, issuedCents: issued.a,
        receivedCents: rec.reduce((s, r) => s + r.a, 0), receivedCash: (rec.find(r => r.method === 'cash') || { a: 0 }).a,
        outstandingCents: outstanding.reduce((s, r) => s + r.balanceCents, 0), overdueCents: outstanding.filter(r => r.overdue).reduce((s, r) => s + r.balanceCents, 0), openCount: outstanding.length,
      };
    },
  };
}

module.exports = { setupInvoices, METHODS };
