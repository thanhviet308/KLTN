/* global require */
/* eslint-disable @typescript-eslint/no-require-imports -- The API test runner loads the CommonJS build. */
const { test } = require('node:test');
const assert = require('node:assert/strict');
require('reflect-metadata');
const {
  serializeBuyer,
  demoInvoice,
} = require('../dist/modules/business/demo-invoice');
const {
  BusinessController,
} = require('../dist/modules/business/business.controller');

const buyer = {
  kind: 'business',
  name: 'Công ty mẫu',
  address: 'Địa chỉ demo',
  identifier: '0000000000-001',
};
const paid = {
  code: 'PPGDEMO',
  amount: 59000,
  planId: 'pro_monthly',
  issuedAt: new Date(0),
  demoRate: 10,
};

test('Anonymous demo invoice is stable, inclusive of VAT and absent before payment', () => {
  assert.equal(serializeBuyer(undefined), null);
  assert.equal(demoInvoice({ ...paid, issuedAt: null }), null);
  const invoice = demoInvoice(paid);
  assert.equal(invoice.buyer, null);
  assert.equal(invoice.net, 53636);
  assert.equal(invoice.net + invoice.tax, paid.amount);
  assert.deepEqual(demoInvoice(paid), invoice);
});

test('Buyer details are validated by kind and cannot override amounts', () => {
  const invoiceBuyer = serializeBuyer({
    ...buyer,
    name: '  ' + buyer.name,
    total: 1,
  });
  assert.deepEqual(demoInvoice({ ...paid, invoiceBuyer }).buyer, buyer);
  assert.throws(() => serializeBuyer({ ...buyer, kind: 'personal' }));
  assert.throws(() => serializeBuyer({ ...buyer, address: ' ' }));
  assert.throws(() => serializeBuyer({ ...buyer, kind: 'other' }));
  assert.ok(
    serializeBuyer({ ...buyer, kind: 'personal', identifier: '000000000000' }),
  );
});

test('Invoice history uses the authenticated owner, and lookup by code requires admin role', async () => {
  const controller = new BusinessController(
    {
      query: async (sql, args) => {
        assert.match(sql, /user_id=@0 AND transaction_id IS NOT NULL/);
        assert.deepEqual(args, ['owner']);
        return [paid];
      },
    },
    {},
  );
  assert.deepEqual(await controller.invoices({ id: 'owner' }), [
    demoInvoice(paid),
  ]);
  assert.deepEqual(Reflect.getMetadata('auth:roles', controller.adminInvoice), [
    'admin',
  ]);
});

test('Changing buyer replaces the pending QR, retrying the same details reuses it', async () => {
  let pending;
  const manager = {
    query: async (sql, args) => {
      if (sql.includes('SELECT TOP 1 code')) return pending ? [pending] : [];
      if (sql.includes('INSERT INTO business_orders'))
        pending = {
          code: args[0],
          planId: args[2],
          invoiceBuyer: args[5],
          createdAt: new Date(),
        };
      return [];
    },
  };
  const controller = new BusinessController(
    { transaction: (work) => work(manager) },
    { get: () => 'demo' },
  );
  const order = (details) =>
    controller.order({ id: 'buyer' }, 'lite_monthly', details);
  const first = await order();
  const second = await order(buyer);
  assert.notEqual(first.code, second.code);
  assert.equal(second.code, (await order(buyer)).code);
  assert.notEqual(second.code, (await order()).code);
  assert.equal(pending.invoiceBuyer, null);
});
