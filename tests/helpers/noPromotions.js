'use strict';
// A promotionService that gives no contract a promotion, for suites whose
// sequenced database mocks are about something else. The promotion paths have
// their own tests (tests/promotionService.test.js, tests/promotionWiring.test.js).
module.exports = {
  applyToMonthlyPrice: async (_exec, _contractId, price) => ({ price: Number(price), discount: 0, name: null, month: 0, months: 0 }),
  previewMonthlyPrice: async (_exec, _contractId, price) => ({ price: Number(price), discount: 0, name: null, month: 0, months: 0 }),
  applyToInstallFee: async (_exec, _contractId, fee) => ({ fee: Number(fee), discount: 0, name: null }),
  useMonth: async () => true,
  forContract: async () => null,
  selectableInstallPromotion: async () => { throw new Error('no promotions in this suite'); },
  attachToContract: async () => {},
  inForceProductPromotions: async () => [],
  assertCoherent: () => {},
  discountOf: () => 0,
};
