// Sprint 3 (#30–#33): past months keep the figures that applied to them. Written before the fix; the scenarios are
// the ones in the issues (baseline 4d39a21 gave the "actual" values quoted there).
import { describe, it, expect } from 'vitest';
import type { Rec, WorkerP, ItemP, OrderP, SettingP, WagePaymentP } from '../db/types';
import { wageSheet, wageInputsFor, computeGross, settle, liveView } from './wage';
import { advanceBalance } from './advances';
import { listWorkers, listItems, getSettings } from './masters';
import { monthReport, dashboard } from './dashboard';
import { workerForMonth, settingsForMonth, workersForMonth, itemsForMonth, orderForMonth, payrollChangeMonths, unitLocked, settingsFallbackFrom } from './history';

let n = 0;
/** A record entered at `at` (defaults to its business day). */
const rec = (type: Rec['type'], payload: unknown, day: string, at = `${day}T06:00:00.000Z`): Rec =>
  ({ id: `r${String(++n).padStart(5, '0')}`, type, unitId: 'u', payload, by: 'o', role: 'owner', device: 'd', at, day, sync: 'synced' });
const setting = (over: Partial<SettingP> = {}, day = '2026-10-01', at?: string) =>
  rec('setting', { entityId: 'unit', unitName: 'U', ownerPhone: '', lang: 'hi', workingDaysPerMonth: 26, photoRequiredAbovePaise: 200000, holidays: [], ...over }, day, at);
const NOV = Array.from({ length: 30 }, (_, i) => `2026-11-${String(i + 1).padStart(2, '0')}`);
const sunday = (d: string) => new Date(`${d}T00:00:00Z`).getUTCDay() === 0;
const present = (workerId: string, days: string[]) => days.map((d) => rec('attendance', { workerId, status: 'present', otHours: 0 }, d));
const daily: WorkerP = { entityId: 'WD', name: 'Daily', jobTitle: 'weaver', payType: 'daily', dailyRatePaise: 40_000, otRatePaise: 0, joinedOn: '2026-11-01', active: true };
const monthly: WorkerP = { entityId: 'WM', name: 'Monthly', jobTitle: 'weaver', payType: 'monthly', salaryPaise: 1_200_000, otRatePaise: 0, joinedOn: '2026-10-01', active: true };
const grossOf = (recs: Rec[], id: string, month: string) => wageSheet(recs, listWorkers(recs, false), month, getSettings(recs)).find((r) => r.worker.entityId === id)!.settlement.grossPaise;

describe('#30 D1: an unpaid month uses the pay rate in force for it', () => {
  const recs = (): Rec[] => [
    setting(), rec('worker', daily, '2026-11-01'), rec('worker', monthly, '2026-10-01'),
    ...present('WD', NOV.filter((d) => !sunday(d))),
    rec('attendance', { workerId: 'WM', status: 'absent', otHours: 0 }, '2026-11-10'), rec('attendance', { workerId: 'WM', status: 'absent', otHours: 0 }, '2026-11-11'),
    rec('worker', { ...daily, dailyRatePaise: 45_000 }, '2026-12-01'), rec('worker', { ...monthly, salaryPaise: 1_500_000 }, '2026-12-01'),
  ];
  it('November keeps ₹12,000 (daily) and ₹11,076.92 (monthly) after the 1 December raise; December uses the new rate', () => {
    const r = recs();
    expect(grossOf(r, 'WD', '2026-11')).toBe(1_200_000);
    expect(grossOf(r, 'WM', '2026-11')).toBe(1_107_692);
    expect(workerForMonth(r, 'WD', '2026-12')?.dailyRatePaise).toBe(45_000);
    expect(grossOf(r, 'WM', '2026-12')).toBe(1_500_000);
  });
  it('the pay screen and the worker page inputs (wageInputsFor with the month\'s version) agree with the sheet', () => {
    const r = recs();
    const w = workerForMonth(r, 'WD', '2026-11')!;
    const inputs = wageInputsFor(r, w, '2026-11', settingsForMonth(r, '2026-11'));
    const view = liveView(inputs, computeGross(inputs), settle(computeGross(inputs), [], 0));
    expect(view.ratePaise).toBe(40_000);
    expect(view.grossPaise).toBe(1_200_000);
  });
  it('an edit that keeps the rate but changes the name still shows the new name for every month', () => {
    const r = [...recs(), rec('worker', { ...daily, dailyRatePaise: 45_000, name: 'Daily Renamed' }, '2026-12-05')];
    const row = wageSheet(r, listWorkers(r, false), '2026-11', getSettings(r)).find((x) => x.worker.entityId === 'WD')!;
    expect(row.worker.name).toBe('Daily Renamed');
    expect(row.settlement.grossPaise).toBe(1_200_000);
  });
  it('the version with the latest effective day in or before the month wins; entry time breaks a tie on one day', () => {
    const r = [...recs(), rec('worker', { ...daily, dailyRatePaise: 41_000 }, '2026-11-20', '2026-11-20T06:00:00.000Z'), rec('worker', { ...daily, dailyRatePaise: 42_000 }, '2026-11-15', '2026-11-21T06:00:00.000Z')];
    expect(workerForMonth(r, 'WD', '2026-11')?.dailyRatePaise).toBe(41_000);
    const tie = [...recs(), rec('worker', { ...daily, dailyRatePaise: 41_000 }, '2026-11-20', '2026-11-20T06:00:00.000Z'), rec('worker', { ...daily, dailyRatePaise: 43_000 }, '2026-11-20', '2026-11-20T09:00:00.000Z')];
    expect(workerForMonth(tie, 'WD', '2026-11')?.dailyRatePaise).toBe(43_000);
    // A back-dated edit never reaches into a later month that has its own version.
    expect(workerForMonth(r, 'WD', '2026-12')?.dailyRatePaise).toBe(45_000);
  });
  it('backdated employment: months before the first recorded version use the first recorded rate, not a later one', () => {
    // Worker entered on 5 December with joining date 1 November and ₹400; raised to ₹450 on 20 December.
    const r = [setting(), rec('worker', daily, '2026-12-05'), rec('worker', { ...daily, dailyRatePaise: 45_000 }, '2026-12-20'), ...present('WD', ['2026-11-02'])];
    expect(workerForMonth(r, 'WD', '2026-11')?.dailyRatePaise).toBe(40_000);
    expect(workerForMonth(r, 'WD', '2026-10')?.dailyRatePaise).toBe(40_000);
    expect(grossOf(r, 'WD', '2026-11')).toBe(240_000); // (1 present + 5 paid Sundays) × ₹400, default off-day policy
    expect(workerForMonth(r, 'WD', '2026-12')?.dailyRatePaise).toBe(45_000);
    // Once a version exists in January, December stays at ₹450.
    const r2 = [...r, rec('worker', { ...daily, dailyRatePaise: 50_000 }, '2027-01-02')];
    expect(workerForMonth(r2, 'WD', '2026-12')?.dailyRatePaise).toBe(45_000);
    expect(workerForMonth(r2, 'WD', '2027-01')?.dailyRatePaise).toBe(50_000);
  });
  it('the fallback is the actual first recorded version, also when it was changed later the same day; nothing is invented', () => {
    const r = [setting(), rec('worker', { ...daily, dailyRatePaise: 4_000 }, '2026-12-05', '2026-12-05T06:00:00.000Z'),
      rec('worker', daily, '2026-12-05', '2026-12-05T06:05:00.000Z'), rec('worker', { ...daily, dailyRatePaise: 45_000 }, '2026-12-06')];
    expect(workerForMonth(r, 'WD', '2026-11')?.dailyRatePaise).toBe(4_000);
    expect(workerForMonth(r, 'WD', '2026-12')?.dailyRatePaise).toBe(45_000);
    // Undoing the wrong first version is how it is corrected: the next recorded version becomes the first.
    const r2 = [...r, rec('reversal', { targetId: r[1].id, reason: 'typo' }, '2026-12-07')];
    expect(workerForMonth(r2, 'WD', '2026-11')?.dailyRatePaise).toBe(40_000);
    // Same rule for settings and orders: their first recorded version, even when changed the same day.
    const s2 = [setting({ workingDaysPerMonth: 26 }, '2026-12-05', '2026-12-05T06:00:00.000Z'), setting({ workingDaysPerMonth: 30 }, '2026-12-05', '2026-12-05T06:05:00.000Z')];
    expect(settingsForMonth(s2, '2026-11')?.workingDaysPerMonth).toBe(26);
    const o2 = { entityId: 'OX', buyerId: 'B1', orderNo: 'ORD-009', design: 'K', size: '8x10', qty: 10, dueDate: '2026-12-30', receivedOn: '2026-11-20' };
    const os = [rec('order', o2, '2026-12-05', '2026-12-05T06:00:00.000Z'), rec('order', { ...o2, qty: 12 }, '2026-12-05', '2026-12-05T06:05:00.000Z')];
    expect(orderForMonth(os, 'OX', '2026-11')?.qty).toBe(10);
    expect(orderForMonth(os, 'OX', '2026-12')?.qty).toBe(12);
    // No version at all: no rate (the screens show nothing for an unknown worker).
    expect(workerForMonth(r, 'NOBODY', '2026-11')).toBeUndefined();
  });
  it('a reversed rate change does not count', () => {
    const r = recs();
    const raise = r.find((x) => x.type === 'worker' && (x.payload as WorkerP).dailyRatePaise === 45_000)!;
    const r2 = [...r, rec('reversal', { targetId: raise.id, reason: 'typo' }, '2026-12-02')];
    expect(workerForMonth(r2, 'WD', '2026-12')?.dailyRatePaise).toBe(40_000);
  });
  it('a paid month keeps its snapshot', () => {
    const pay = rec('wage_payment', { workerId: 'WM', month: '2026-11', grossPaise: 1_107_692, otPaise: 0, deductions: [], advanceRecoveredPaise: 0, netPaise: 1_107_692, roundingPaise: 8, paidPaise: 1_107_700, mode: 'cash',
      snapshot: { present: 0, half: 0, absent: 2, otHours: 0, pieces: 0, payType: 'monthly', ratePaise: 1_200_000, workingDays: 26 } } as WagePaymentP, '2026-11-30');
    const r = [...recs(), pay];
    const row = wageSheet(r, listWorkers(r, false), '2026-11', getSettings(r)).find((x) => x.worker.entityId === 'WM')!;
    expect(row.payment?.payload.paidPaise).toBe(1_107_700);
    expect(row.inputs.ratePaise).toBe(1_200_000);
  });
});

describe('#30 R4: payroll settings in force for the month', () => {
  it('working days, overtime and off-day policy changed in December leave November as it was', () => {
    const m: WorkerP = { ...monthly, otRatePaise: 5_800 };
    const r: Rec[] = [setting({ overtimeEnabled: true, offDayPolicy: 'sundays_and_holidays' }), rec('worker', m, '2026-10-01'), rec('worker', { ...daily, joinedOn: '2026-11-01' }, '2026-11-01'),
      rec('attendance', { workerId: 'WM', status: 'absent', otHours: 0 }, '2026-11-10'), rec('attendance', { workerId: 'WM', status: 'present', otHours: 3 }, '2026-11-11'),
      ...present('WD', ['2026-11-02', '2026-11-03']),
      setting({ overtimeEnabled: false, offDayPolicy: 'none', workingDaysPerMonth: 30 }, '2026-12-01')];
    const s = settingsForMonth(r, '2026-11')!;
    expect([s.workingDaysPerMonth, s.overtimeEnabled, s.offDayPolicy]).toEqual([26, true, 'sundays_and_holidays']);
    const rows = wageSheet(r, listWorkers(r, false), '2026-11', getSettings(r));
    const wm = rows.find((x) => x.worker.entityId === 'WM')!;
    expect(wm.settlement.grossPaise).toBe(1_200_000 - 46_154); // ÷ 26, not ÷ 30
    expect(wm.settlement.otPaise).toBe(17_400);                // overtime was on in November
    const wd = rows.find((x) => x.worker.entityId === 'WD')!;
    expect(wd.inputs.offDays).toBe(5);                         // Sundays 1, 8, 15, 22, 29 under November's policy
    expect(settingsForMonth(r, '2026-12')?.offDayPolicy).toBe('none');
  });
  it('unit name, slip sections and operator permissions are always the latest (they are not payroll values)', () => {
    const r: Rec[] = [setting({ unitName: 'Old', workingDaysPerMonth: 26 }), setting({ unitName: 'New', workingDaysPerMonth: 30, operatorPerms: { addEntries: false, editPast: false, seePrices: true, export: false } }, '2026-12-01')];
    const s = settingsForMonth(r, '2026-11')!;
    expect(s.unitName).toBe('New');
    expect(s.operatorPerms?.addEntries).toBe(false);
    expect(s.workingDaysPerMonth).toBe(26);
  });
  it('payrollChangeMonths: the locked months whose pay values a worker or setting edit would change', () => {
    const r: Rec[] = [setting(), rec('worker', daily, '2026-11-01')];
    const s = getSettings(r) as SettingP;
    const nov = new Set(['2026-11']); const dec = new Set(['2026-12']);
    expect(payrollChangeMonths(r, 'worker', { ...daily, name: 'x' }, '2026-12-03', dec)).toEqual([]);
    expect(payrollChangeMonths(r, 'worker', { ...daily, dailyRatePaise: 45_000 }, '2026-12-03', nov)).toEqual([]); // November keeps its own version
    expect(payrollChangeMonths(r, 'worker', { ...daily, dailyRatePaise: 45_000 }, '2026-11-20', nov)).toEqual(['2026-11']); // dated inside the locked month
    expect(payrollChangeMonths(r, 'worker', { ...daily, dailyRatePaise: 45_000 }, '2026-12-03', dec)).toEqual(['2026-12']);
    expect(payrollChangeMonths(r, 'setting', { ...s, unitName: 'x', slipSections: { signature: false } }, '2026-12-03', dec)).toEqual([]);
    expect(payrollChangeMonths(r, 'setting', { ...s, workingDaysPerMonth: 30 }, '2026-12-03', dec)).toEqual(['2026-12']);
    expect(payrollChangeMonths(r, 'setting', { ...s, workingDaysPerMonth: 30 }, '2026-12-03', nov)).toEqual([]);
    // Holidays are dated facts: one list for every month; a holiday added or removed inside a locked month changes it.
    expect(payrollChangeMonths(r, 'setting', { ...s, holidays: ['2026-11-09'] }, '2026-12-03', nov)).toEqual(['2026-11']);
    expect(payrollChangeMonths(r, 'setting', { ...s, holidays: ['2026-12-25'] }, '2026-12-03', nov)).toEqual([]);
    // A brand-new worker whose joining date reaches a locked month would add a row with pay to it: refused.
    expect(payrollChangeMonths(r, 'worker', { ...daily, entityId: 'WN', joinedOn: '2026-10-15' }, '2026-12-03', nov)).toEqual(['2026-11']);
    expect(payrollChangeMonths(r, 'worker', { ...daily, entityId: 'WN', joinedOn: '2026-11-30' }, '2026-12-03', nov)).toEqual(['2026-11']);
    expect(payrollChangeMonths(r, 'worker', { ...daily, entityId: 'WN', joinedOn: '2026-12-01' }, '2026-12-03', nov)).toEqual([]);
    // A worker first entered in December with a November joining date (before November was locked): November uses the
    // first recorded rate, so a December raise does not change it.
    const late = [...r, rec('worker', { ...daily, entityId: 'WL' }, '2026-12-05')];
    expect(payrollChangeMonths(late, 'worker', { ...daily, entityId: 'WL', dailyRatePaise: 45_000 }, '2026-12-20', nov)).toEqual([]);
    // A December joiner entered in December: locked November is before the joining date, so a raise changes nothing there.
    const decJoiner = [...r, rec('worker', { ...daily, entityId: 'WJ', joinedOn: '2026-12-05' }, '2026-12-05')];
    expect(payrollChangeMonths(decJoiner, 'worker', { ...daily, entityId: 'WJ', joinedOn: '2026-12-05', dailyRatePaise: 45_000 }, '2026-12-20', nov)).toEqual([]);
    // Undoing the first recorded version, which locked November uses, changes it; undoing the raise does not.
    const v = late.find((x) => x.type === 'worker' && (x.payload as WorkerP).entityId === 'WL')!;
    const raise = rec('worker', { ...daily, entityId: 'WL', dailyRatePaise: 45_000 }, '2026-12-20');
    expect(payrollChangeMonths([...late, raise], 'reversal', { targetId: v.id, reason: 'x' }, '2026-12-21', nov)).toEqual(['2026-11']);
    expect(payrollChangeMonths([...late, raise], 'reversal', { targetId: raise.id, reason: 'x' }, '2026-12-21', nov)).toEqual([]);
    expect(payrollChangeMonths([...late, raise], 'reversal', { targetId: v.id, reason: 'x' }, '2026-12-21', new Set(['2026-10']))).toEqual([]);
  });
});

describe('#31 D2: deactivation keeps history and what is owed', () => {
  const w: WorkerP = { ...monthly, entityId: 'W2', name: 'Paid then gone' };
  const item: ItemP = { entityId: 'I2', name: 'Jute', kind: 'raw', unit: 'kg', lowStockQty: 0, active: true };
  const base = (): Rec[] => [setting(), rec('worker', w, '2026-10-01'), rec('item', item, '2026-10-01'),
    rec('advance', { workerId: 'W2', amountPaise: 500_000, mode: 'cash' }, '2026-11-10'),
    rec('stock_in', { itemId: 'I2', qty: 10_000 }, '2026-11-05'), rec('stock_out', { itemId: 'I2', qty: 10_000, purpose: 'production' }, '2026-11-25'),
    rec('wage_payment', { workerId: 'W2', month: '2026-11', grossPaise: 1_200_000, otPaise: 0, deductions: [], advanceRecoveredPaise: 0, netPaise: 1_200_000, roundingPaise: 0, paidPaise: 1_200_000, mode: 'cash',
      snapshot: { present: 25, half: 0, absent: 0, otHours: 0, pieces: 0, payType: 'monthly', ratePaise: 1_200_000, workingDays: 26, advanceOutstandingPaise: 500_000 } } as WagePaymentP, '2026-11-30'),
    rec('worker', { ...w, active: false }, '2026-12-02'), rec('item', { ...item, active: false }, '2026-12-02')];
  it('the November report keeps the deactivated worker and item; totals match the cash paid', () => {
    const r = base();
    const rep = monthReport(r, '2026-11', '2026-12-25', workersForMonth(r, '2026-11'), itemsForMonth(r, '2026-11'), getSettings(r));
    expect(rep.wages.map((x) => x.worker.entityId)).toEqual(['W2']);
    expect(rep.wageTotals.paid).toBe(1_200_000);
    expect(rep.attendance.map((x) => x.worker.entityId)).toEqual(['W2']);
    expect(rep.stock.map((x) => x.item.entityId)).toEqual(['I2']);
    expect(rep.cashOutPaise).toBe(1_700_000);
  });
  it('Home keeps the ₹5,000 advance a deactivated worker still owes', () => {
    const r = base();
    const d = dashboard(r, '2026-12-25', listWorkers(r), listItems(r), getSettings(r));
    expect(d.advancesOutstandingPaise).toBe(500_000);
    expect(advanceBalance(r, 'W2')).toBe(500_000);
  });
  it('an unpaid worker deactivated in December is in November\'s wage sheet and pending total (lock eligibility)', () => {
    const g: WorkerP = { ...monthly, entityId: 'W3', name: 'Unpaid gone' };
    const r: Rec[] = [setting(), rec('worker', g, '2026-10-01'), rec('worker', { ...g, active: false }, '2026-12-02')];
    const rows = wageSheet(r, workersForMonth(r, '2026-11'), '2026-11', getSettings(r));
    expect(rows.map((x) => x.worker.entityId)).toEqual(['W3']);
    expect(rows[0].payment).toBeUndefined();
  });
  it('workersForMonth: active in the month, or with entries for it; a worker inactive throughout with nothing is left out', () => {
    const a: WorkerP = { ...monthly, entityId: 'A', name: 'A' };
    const gone: WorkerP = { ...monthly, entityId: 'G', name: 'G' };
    const late: WorkerP = { ...monthly, entityId: 'L', name: 'L', joinedOn: '2026-12-10' };
    const piece: WorkerP = { ...monthly, entityId: 'P', name: 'P', payType: 'piece', pieceRatePaise: 1000, active: false };
    const r: Rec[] = [setting(), rec('worker', a, '2026-10-01'), rec('worker', gone, '2026-09-01'), rec('worker', { ...gone, active: false }, '2026-10-05'),
      rec('worker', late, '2026-12-10'), rec('worker', piece, '2026-09-01'), rec('piece_entry', { workerId: 'P', count: 3, pieceRatePaise: 1000 }, '2026-11-04')];
    expect(workersForMonth(r, '2026-11').map((w) => w.entityId)).toEqual(['A', 'P']);
    expect(workersForMonth(r, '2026-10').map((w) => w.entityId).sort()).toEqual(['A', 'G']); // G was active until 5 Oct
  });
  it('itemsForMonth: active, or with a non-zero opening, or moved in the month', () => {
    const empty: ItemP = { ...item, entityId: 'E', name: 'Empty', active: false };
    const stocked: ItemP = { ...item, entityId: 'S', name: 'Stocked', active: false };
    const r: Rec[] = [setting(), rec('item', empty, '2026-09-01'), rec('item', stocked, '2026-09-01'), rec('stock_in', { itemId: 'S', qty: 5_000 }, '2026-09-03')];
    expect(itemsForMonth(r, '2026-11').map((i) => i.entityId)).toEqual(['S']);
  });
});

describe('#32 D3 + R2: a month\'s orders as of its end', () => {
  const o: OrderP = { entityId: 'O1', buyerId: 'B1', orderNo: 'ORD-001', design: 'Kashan', size: '8x10', qty: 20, dueDate: '2026-11-25', pricePaise: 100_000, receivedOn: '2026-11-01' };
  const base = (): Rec[] => [setting(), rec('buyer', { entityId: 'B1', name: 'Buyer', active: true }, '2026-11-01'), rec('order', o, '2026-11-01'),
    rec('delivery', { orderId: 'O1', qty: 12 }, '2026-11-20'), rec('delivery', { orderId: 'O1', qty: 8 }, '2026-12-10')];
  it('D3: the November summary agrees with the November order rows (viewed on 25 December)', () => {
    const rep = monthReport(base(), '2026-11', '2026-12-25', [], [], undefined);
    expect(rep.orderList[0]).toMatchObject({ pending: 8, overdue: true, amountPendingPaise: 800_000 });
    expect(rep.orders).toMatchObject({ open: 1, overdue: 1, amountPendingPaise: 800_000, received: 1, delivered: 12 });
  });
  it('R2: a quantity and price amended on 5 December leave November at 20 × ₹1,000', () => {
    const r = [...base(), rec('order', { ...o, qty: 25, pricePaise: 120_000, dueDate: '2026-12-31', design: 'Kashan Royal' }, '2026-12-05')];
    const nov = monthReport(r, '2026-11', '2026-12-25', [], [], undefined).orderList[0];
    expect(nov).toMatchObject({ qty: 20, pending: 8, dueDate: '2026-11-25', overdue: true, amountPendingPaise: 800_000, design: 'Kashan Royal' });
    const dec = monthReport(r, '2026-12', '2026-12-25', [], [], undefined).orderList[0];
    expect(dec).toMatchObject({ qty: 25, delivered: 20, pending: 5, amountPendingPaise: 600_000 });
  });
  it('R2: an order entered later keeps its first recorded version for earlier months; later amendments do not reach back', () => {
    const late: OrderP = { ...o, entityId: 'O2', orderNo: 'ORD-002', receivedOn: '2026-11-03' };
    // Entered on 4 December for a November order, corrected the same month to 22, amended in January to 30.
    const r = [...base(), rec('order', late, '2026-12-04'), rec('order', { ...late, qty: 22 }, '2026-12-06'), rec('order', { ...late, qty: 30 }, '2027-01-06')];
    expect(orderForMonth(r, 'O2', '2026-11')?.qty).toBe(20); // the first recorded version; the 6 December amendment applies from its date
    expect(orderForMonth(r, 'O2', '2026-12')?.qty).toBe(22);
    expect(orderForMonth(r, 'O2', '2027-01')?.qty).toBe(30);
    expect(monthReport(r, '2026-11', '2027-01-10', [], [], undefined).orderList.find((x) => x.orderNo === 'ORD-002')?.qty).toBe(20);
  });
  it('R2: a price hidden from an operator stays hidden (no price in the version as of the month end)', () => {
    const noPrice = (x: Rec): Rec => (x.type === 'order' ? { ...x, payload: { ...(x.payload as OrderP), pricePaise: undefined } } : x);
    const rep = monthReport(base().map(noPrice), '2026-11', '2026-12-25', [], [], undefined);
    expect(rep.orderList[0].amountPendingPaise).toBeUndefined();
    expect(rep.orders.amountPendingPaise).toBe(0);
  });
});

describe('#33 D7: an item\'s unit is fixed after its first movement', () => {
  const item: ItemP = { entityId: 'I1', name: 'Wool', kind: 'raw', unit: 'kg', lowStockQty: 0, active: true };
  it('no movement → may change; any movement, also a reversed one or a delivery from it → fixed', () => {
    const r: Rec[] = [rec('item', item, '2026-10-01')];
    expect(unitLocked(r, 'I1')).toBe(false);
    const inRec = rec('stock_in', { itemId: 'I1', qty: 25_000 }, '2026-11-05');
    expect(unitLocked([...r, inRec], 'I1')).toBe(true);
    expect(unitLocked([...r, inRec, rec('reversal', { targetId: inRec.id, reason: 'x' }, '2026-11-06')], 'I1')).toBe(true);
    expect(unitLocked([...r, rec('delivery', { orderId: 'O', qty: 1, finishedItemId: 'I1' }, '2026-11-05')], 'I1')).toBe(true);
    expect(unitLocked([...r, rec('stock_adjust', { itemId: 'OTHER', qtyDelta: 5, reason: 'other', note: 'x' }, '2026-11-05')], 'I1')).toBe(false);
  });
  it('a refused movement does not fix the unit', () => {
    const refused = { ...rec('stock_in', { itemId: 'I1', qty: 1000 }, '2026-11-05'), sync: 'rejected' as const };
    expect(unitLocked([rec('item', item, '2026-10-01'), refused], 'I1')).toBe(false);
  });
});

describe('H-001 (#38): months before the first recorded payroll settings are flagged, not presented as checked', () => {
  const unit = (): Rec[] => [setting({}, '2026-12-05'), rec('worker', monthly, '2026-12-05')];
  it('settingsFallbackFrom: the first setting\'s day for a month that ends before it; nothing once a setting is dated in or before the month', () => {
    expect(settingsFallbackFrom(unit(), '2026-11')).toBe('2026-12-05');
    expect(settingsFallbackFrom(unit(), '2026-10')).toBe('2026-12-05');
    expect(settingsFallbackFrom(unit(), '2026-12')).toBeUndefined();
    expect(settingsFallbackFrom([...unit(), setting({ offDayPolicy: 'none' }, '2026-11-01')], '2026-11')).toBeUndefined();
    expect(settingsFallbackFrom([], '2026-11')).toBeUndefined();
  });
  it('the month report carries the warning while a fallback month has unpaid wages, and not once they are paid', () => {
    const r = unit();
    expect(monthReport(r, '2026-11', '2026-12-26', workersForMonth(r, '2026-11'), [], getSettings(r)).settingsFallbackFrom).toBe('2026-12-05');
    expect(monthReport(r, '2026-12', '2026-12-26', workersForMonth(r, '2026-12'), [], getSettings(r)).settingsFallbackFrom).toBeUndefined();
    const paid = [...r, rec('wage_payment', { workerId: 'WM', month: '2026-11', grossPaise: 1_200_000, otPaise: 0, deductions: [], advanceRecoveredPaise: 0, netPaise: 1_200_000, roundingPaise: 0, paidPaise: 1_200_000, mode: 'cash',
      snapshot: { present: 0, half: 0, absent: 0, otHours: 0, pieces: 0, payType: 'monthly', ratePaise: 1_200_000, workingDays: 26 } } as WagePaymentP, '2026-12-06')];
    expect(monthReport(paid, '2026-11', '2026-12-26', workersForMonth(paid, '2026-11'), [], getSettings(paid)).settingsFallbackFrom).toBeUndefined();
  });
});

describe('Sprint 3 blocker: a joining-date change must not alter a locked month', () => {
  // Daily ₹400, joined 1 November 2026, no marks, paid Sundays (1, 8, 15, 22, 29): November ₹2,000.
  const g: WorkerP = { ...daily, entityId: 'WG', name: 'Guddu', joinedOn: '2026-11-01' };
  const base = (): Rec[] => [setting({ offDayPolicy: 'sundays' }), rec('worker', g, '2026-11-01')];
  const nov = new Set(['2026-11']);
  it('reproduction: moving the joining date to 20 November turns November ₹2,000 into ₹800', () => {
    expect(grossOf(base(), 'WG', '2026-11')).toBe(200_000);
    expect(grossOf([...base(), rec('worker', { ...g, joinedOn: '2026-11-20' }, '2026-12-03')], 'WG', '2026-11')).toBe(80_000);
  });
  it('an edit that moves the joining date inside, into or out of a locked month is refused', () => {
    expect(payrollChangeMonths(base(), 'worker', { ...g, joinedOn: '2026-11-20' }, '2026-12-03', nov)).toEqual(['2026-11']);
    expect(payrollChangeMonths(base(), 'worker', { ...g, joinedOn: '2026-12-02' }, '2026-12-03', nov)).toEqual(['2026-11']);
    const m: WorkerP = { ...monthly, entityId: 'WM2', joinedOn: '2026-11-01' };
    expect(payrollChangeMonths([...base(), rec('worker', m, '2026-11-01')], 'worker', { ...m, joinedOn: '2026-11-15' }, '2026-12-03', nov)).toEqual(['2026-11']);
  });
  it('legitimate edits stay allowed: earlier joining (November still counts from its 1st), name only, months that are not locked', () => {
    expect(payrollChangeMonths(base(), 'worker', { ...g, joinedOn: '2026-10-15' }, '2026-12-03', nov)).toEqual([]);
    expect(payrollChangeMonths(base(), 'worker', { ...g, name: 'Guddu Ram' }, '2026-12-03', nov)).toEqual([]);
    expect(payrollChangeMonths(base(), 'worker', { ...g, joinedOn: '2026-11-20' }, '2026-12-03', new Set(['2026-10', '2026-12']))).toEqual([]);
  });
  it('reversals: undoing a version that moved the joining date is refused; undoing a name-only version is not', () => {
    const moved = rec('worker', { ...g, joinedOn: '2026-11-20' }, '2026-11-25');
    const named = rec('worker', { ...g, joinedOn: '2026-11-20', name: 'Guddu Ram' }, '2026-12-02');
    const r = [...base(), moved, named];
    expect(grossOf(r, 'WG', '2026-11')).toBe(80_000);
    expect(payrollChangeMonths(r, 'reversal', { targetId: named.id, reason: 'x' }, '2026-12-04', nov)).toEqual([]);
    expect(payrollChangeMonths(r.filter((x) => x !== named), 'reversal', { targetId: moved.id, reason: 'x' }, '2026-12-04', nov)).toEqual(['2026-11']);
  });
});
