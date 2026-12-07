// Where a contract's promotion reaches the money: the three places that price
// an installation or a monthly charge all go through promotionService, in the
// same transaction as the invoice.
const fs = require('fs');
const path = require('path');
const read = (f) => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');

test('a new contract copies the promotion inside its own transaction', () => {
  const src = read('src/routes/contracts.js');
  const at = src.indexOf('promotionService.selectableInstallPromotion(exec, req.orgId, req.body.promotion_id)');
  expect(at).toBeGreaterThan(src.indexOf('INSERT INTO contracts'));
  expect(at).toBeLessThan(src.indexOf('await conn.commit()', at));
  expect(src).toContain('promotionService.attachToContract(exec, {');
});

test('the installation invoice is raised for the charge after the promotion, or not at all', () => {
  const src = read('src/services/lifecycleService.js');
  expect(src).toContain('promotionService.applyToInstallFee(conn.query.bind(conn), order.contract_id || null, fee)');
  expect(src).toMatch(/if \(promo\.fee > 0\) \{\s*invoice = await billingService\.createOneOffInvoice\(/);
  expect(src).toContain('amount: promo.fee,');
});

test('the recurring invoice uses a promotion month, except in a trial', () => {
  const src = read('src/services/billingService.js');
  expect(src).toContain('promotionService.applyToMonthlyPrice(conn.execute.bind(conn), contract.id, listPrice)');
  expect(src).toMatch(/const promo = inTrial\s*\? \{ price: money\.round\(listPrice\), discount: 0 \}/);
});

test('a hand-made invoice with a contract charge prices it the same way and counts the month in its transaction', () => {
  const src = read('src/routes/invoices.js');
  expect(src).toContain('promotionService.previewMonthlyPrice(db.query.bind(db), contract.id,');
  const use = src.indexOf('promotionService.useMonth(conn.execute.bind(conn), contractId)');
  expect(use).toBeGreaterThan(src.indexOf('await conn.beginTransaction()', src.indexOf('promoMonths = []')));
});

test('a promotion is checked as a whole before it is saved', () => {
  const src = read('src/routes/promotions.js');
  expect(src).toMatch(/validate\(createPromotion, \{ strip: false \}\), coherent, ctrl\.create/);
  expect(src).toMatch(/validate\(updatePromotion, \{ strip: false \}\), coherent, ctrl\.update/);
  expect(src.indexOf("router.get('/install-options'")).toBeLessThan(src.indexOf("router.get('/:id'"));
});
