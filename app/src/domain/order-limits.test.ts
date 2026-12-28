// Sprint 4A (L-001, #44): the device refuses an order version or an order undo below the active delivered quantity,
// with the same rule as the server, and refused or undone deliveries never count in a total.
import { describe, it, expect } from 'vitest';
import type { Rec, OrderP } from '../db/types';
import * as orders from './orders';
import { monthReport } from './dashboard';

let n = 0;
const rec = (type: Rec['type'], payload: unknown, over: Partial<Rec> = {}): Rec => {
  n += 1;
  return { id: `r${n}`, type, unitId: 'u', payload, by: 'o', role: 'owner', device: 'd', at: `2026-12-10T10:00:${String(n % 60).padStart(2, '0')}.${String(n).padStart(3, '0')}Z`, day: '2026-12-10', sync: 'synced', ...over };
};
const order = (entityId: string, qty: number, over: Partial<OrderP> = {}): OrderP => ({ entityId, buyerId: 'b', orderNo: 'ORD-001', design: 'Kashan', size: '8x10', qty, dueDate: '2027-01-31', receivedOn: '2026-12-01', ...over });
const delivery = (orderId: string, qty: number, over: Partial<Rec> = {}) => rec('delivery', { orderId, qty }, over);
const undo = (target: Rec, over: Partial<Rec> = {}) => rec('reversal', { targetId: target.id, reason: 'x' }, over);

describe('order versions below what was delivered (#44)', () => {
  it('20 ordered, 12 delivered: 10 and 11 refused, 12 and 25 accepted', () => {
    const recs = [rec('order', order('o1', 20)), delivery('o1', 12)];
    expect(orders.orderVersionProblem(recs, order('o1', 10))).toBe('below_delivered');
    expect(orders.orderVersionProblem(recs, order('o1', 11))).toBe('below_delivered');
    expect(orders.orderVersionProblem(recs, order('o1', 12))).toBe('');
    expect(orders.orderVersionProblem(recs, order('o1', 25))).toBe('');
    expect(orders.activeDelivered(recs, 'o1')).toBe(12);
  });
  it('refused and undone deliveries do not count', () => {
    const undone = delivery('o1', 5);
    const recs = [rec('order', order('o1', 20)), delivery('o1', 4), delivery('o1', 8, { sync: 'rejected' }), undone, undo(undone)];
    expect(orders.activeDelivered(recs, 'o1')).toBe(4);
    expect(orders.orderVersionProblem(recs, order('o1', 4))).toBe('');
    expect(orders.orderVersionProblem(recs, order('o1', 3))).toBe('below_delivered');
  });
  it('an order already delivered beyond its quantity (older data) may be raised or kept, not lowered', () => {
    const recs = [rec('order', order('o1', 20)), delivery('o1', 20), delivery('o1', 8)];
    expect(orders.orderVersionProblem(recs, order('o1', 19))).toBe('below_delivered');
    expect(orders.orderVersionProblem(recs, order('o1', 20, { notes: 'buyer took 28' }))).toBe('');
    expect(orders.orderVersionProblem(recs, order('o1', 25))).toBe('');
  });
  it('a new order with no deliveries is never refused', () => {
    expect(orders.orderVersionProblem([], order('new', 1))).toBe('');
  });
});

describe('undoing an order version (#44)', () => {
  it('back to 10 with 15 delivered is refused; undoing the older version changes nothing', () => {
    const v1 = rec('order', order('o1', 10)); const v2 = rec('order', order('o1', 20));
    const recs = [v1, v2, delivery('o1', 15)];
    expect(orders.orderUndoProblem(recs, v2)).toBe('below_delivered');
    expect(orders.orderUndoProblem(recs, v1)).toBe('');
  });
  it('the only version of an order with deliveries cannot be undone until the deliveries are', () => {
    const only = rec('order', order('o2', 5)); const d = delivery('o2', 2);
    expect(orders.orderUndoProblem([only, d], only)).toBe('order_has_deliveries');
    expect(orders.orderUndoProblem([only, d, undo(d)], only)).toBe('');
    expect(orders.orderUndoProblem([only], only)).toBe('');
  });
  it('other entries are not affected', () => {
    const d = delivery('o3', 2);
    expect(orders.orderUndoProblem([rec('order', order('o3', 2)), d], d)).toBe('');
  });
});

describe('refused deliveries never count in a total', () => {
  it('order page, Home counts and the month report count only accepted deliveries', () => {
    const recs = [rec('order', order('o1', 20)), delivery('o1', 12), delivery('o1', 8), delivery('o1', 8, { sync: 'rejected', rejectReason: 'exceeds_order' })];
    const v = orders.orderViews(recs, '2026-12-11')[0];
    expect([v.deliveredQty, v.pendingQty, v.status]).toEqual([20, 0, 'delivered']);
    expect(monthReport(recs, '2026-12', '2026-12-11', [], [], undefined).orders.delivered).toBe(20);
  });
});
