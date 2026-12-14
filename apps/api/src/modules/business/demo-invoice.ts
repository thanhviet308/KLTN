import { BadRequestException } from '@nestjs/common';

export function serializeBuyer(input: unknown) {
  if (input == null) return null;
  const { kind, name, address, identifier } = input as Record<string, unknown>;
  if (
    (kind !== 'personal' && kind !== 'business') ||
    typeof name !== 'string' ||
    !name.trim() ||
    name.length > 160 ||
    typeof address !== 'string' ||
    !address.trim() ||
    address.length > 300 ||
    typeof identifier !== 'string' ||
    !(kind === 'personal' ? /^\d{12}$/ : /^\d{10}(-\d{3})?$/).test(
      identifier.trim(),
    )
  ) {
    throw new BadRequestException(
      'Thông tin người mua trên hóa đơn chưa hợp lệ.',
    );
  }
  return JSON.stringify({
    kind,
    name: name.trim(),
    address: address.trim(),
    identifier: identifier.trim(),
  });
}

export interface InvoiceRow {
  code: string;
  amount: number;
  planId: string;
  invoiceBuyer: string | null;
  issuedAt: Date | string | null;
  demoRate: number | null;
}

export function demoInvoice(row: InvoiceRow) {
  if (!row.issuedAt || row.demoRate == null) return null;
  const net = Math.round((row.amount * 100) / (100 + row.demoRate));
  return {
    number: 'DEMO-' + row.code,
    issuedAt: new Date(row.issuedAt).toISOString(),
    planId: row.planId,
    buyer: row.invoiceBuyer ? JSON.parse(row.invoiceBuyer) : null,
    net,
    rate: row.demoRate,
    tax: row.amount - net,
    total: row.amount,
  };
}
