// Sprint 3 (#31, #32): the Excel file of a past month matches the screen: deactivated workers and items stay, and the
// Summary sheet's order figures are the month's own (the same as the Orders sheet).
import { describe, it, expect } from 'vitest';
import type { Rec, WorkerP, ItemP, OrderP, WagePaymentP } from '../../db/types';
import { monthReport } from '../../domain/dashboard';
import { getSettings } from '../../domain/masters';
import { workersForMonth, itemsForMonth } from '../../domain/history';
import { exportMonthXlsx } from './export';
import { translate } from '../../i18n';

const L = (k: string, v?: Record<string, string>) => translate('en', k, v); // the label the export writes (Hindi until the English dictionaries load)

let n = 0;
const rec = (type: Rec['type'], payload: unknown, day: string): Rec => ({ id: `x${++n}`, type, unitId: 'u', payload, by: 'o', role: 'owner', device: 'd', at: `${day}T06:00:00.000Z`, day, sync: 'synced' });

const w: WorkerP = { entityId: 'W2', name: 'Salim', jobTitle: 'weaver', payType: 'monthly', salaryPaise: 1_200_000, otRatePaise: 0, joinedOn: '2026-10-01', active: true };
const item: ItemP = { entityId: 'I2', name: 'Jute', kind: 'raw', unit: 'kg', lowStockQty: 0, active: true };
const o: OrderP = { entityId: 'O1', buyerId: 'B1', orderNo: 'ORD-001', design: 'Kashan', size: '8x10', qty: 20, dueDate: '2026-11-25', pricePaise: 100_000, receivedOn: '2026-11-01' };
const recs: Rec[] = [
  rec('setting', { entityId: 'unit', unitName: 'U', ownerPhone: '', lang: 'hi', workingDaysPerMonth: 26, photoRequiredAbovePaise: 200000, holidays: [] }, '2026-10-01'),
  rec('worker', w, '2026-10-01'), rec('item', item, '2026-10-01'),
  rec('stock_in', { itemId: 'I2', qty: 10_000 }, '2026-11-05'), rec('stock_out', { itemId: 'I2', qty: 10_000, purpose: 'production' }, '2026-11-25'),
  rec('wage_payment', { workerId: 'W2', month: '2026-11', grossPaise: 1_200_000, otPaise: 0, deductions: [], advanceRecoveredPaise: 0, netPaise: 1_200_000, roundingPaise: 0, paidPaise: 1_200_000, mode: 'cash',
    snapshot: { present: 25, half: 0, absent: 0, otHours: 0, pieces: 0, payType: 'monthly', ratePaise: 1_200_000, workingDays: 26 } } as WagePaymentP, '2026-11-30'),
  rec('buyer', { entityId: 'B1', name: 'Buyer', active: true }, '2026-11-01'), rec('order', o, '2026-11-01'),
  rec('delivery', { orderId: 'O1', qty: 12 }, '2026-11-20'), rec('delivery', { orderId: 'O1', qty: 8 }, '2026-12-10'),
  rec('order', { ...o, qty: 25 }, '2026-12-05'),
  rec('worker', { ...w, active: false }, '2026-12-02'), rec('item', { ...item, active: false }, '2026-12-02'),
];

async function sheets(prices: boolean) {
  const r = monthReport(recs, '2026-11', '2026-12-25', workersForMonth(recs, '2026-11'), itemsForMonth(recs, '2026-11'), getSettings(recs));
  const blob = await exportMonthXlsx(r, 'U', 'en', { prices });
  const ExcelJS = (await import('exceljs')).default;
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(new Uint8Array(await blob.arrayBuffer()) as unknown as Parameters<typeof wb.xlsx.load>[0]);
  const summary = new Map<string, unknown>();
  wb.worksheets[0].eachRow((row) => { const k = row.getCell(1).value; if (typeof k === 'string') summary.set(k, row.getCell(2).value); });
  return { wb, summary };
}

describe('#31 #32: the November export viewed on 25 December', () => {
  it('keeps the deactivated worker (paid ₹12,000) and item, and the Summary order figures match the Orders sheet', async () => {
    const { wb, summary } = await sheets(true);
    expect(wb.worksheets[2].getRow(2).getCell(1).value).toBe('Salim');
    expect(summary.get(L('wages.totalPaid'))).toBe(12_000);
    expect(wb.worksheets[1].getRow(2).getCell(1).value).toBe('Salim');
    expect(wb.worksheets[3].getRow(2).getCell(1).value).toBe('Jute');
    expect([summary.get(L('month.open')), summary.get(L('month.overdue')), summary.get(L('month.amountPending'))]).toEqual([1, 1, 8_000]);
    const orders = wb.worksheets[4];
    expect([orders.getRow(2).getCell(5).value, orders.getRow(2).getCell(7).value, orders.getRow(2).getCell(11).value]).toEqual([20, 8, 8_000]);
  });
  it('without price permission neither sheet carries an amount', async () => {
    const { wb, summary } = await sheets(false);
    expect(summary.has(L('month.amountPending'))).toBe(false);
    expect(wb.worksheets[4].getRow(1).cellCount).toBe(10);
  });
});

describe('H-001 (#38): the export flags a month that uses fallback rules', () => {
  it('Summary sheet: a warning row while unpaid wages use the first recorded setting; none when rules are recorded for the month', async () => {
    const fresh: Rec[] = [rec('setting', { entityId: 'unit', unitName: 'U', ownerPhone: '', lang: 'hi', workingDaysPerMonth: 26, photoRequiredAbovePaise: 200000, holidays: [] }, '2026-12-05'), rec('worker', { ...w, entityId: 'W9', name: 'Naya' }, '2026-12-05')];
    const r = monthReport(fresh, '2026-11', '2026-12-26', workersForMonth(fresh, '2026-11'), [], getSettings(fresh));
    const ExcelJS = (await import('exceljs')).default;
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(new Uint8Array(await (await exportMonthXlsx(r, 'U', 'en')).arrayBuffer()) as unknown as Parameters<typeof wb.xlsx.load>[0]);
    const firstCells: unknown[] = []; wb.worksheets[0].eachRow((row) => firstCells.push(row.getCell(1).value));
    expect(firstCells).toContain(L('history.fallback', { day: '2026-12-05' }));
    const { summary } = await sheets(true); // November of the main example: rules recorded on 1 October
    const prefix = L('history.fallback', { day: '§' }).split('§')[0];
    expect(prefix.length).toBeGreaterThan(10);
    expect([...summary.keys()].some((k) => k.startsWith(prefix))).toBe(false);
  });
});
