import { useMemo, useState } from 'react';
import { useSeededFields } from '../../lib/useSeededFields';
import { useNavigate, useParams } from 'react-router-dom';
import { Plus } from 'lucide-react';
import { PageHeader } from '../../components/ui/PageHeader';
import { FormActions } from '../../components/ui/FormActions';

import { Card } from '../../components/ui/Card';
import { Button } from '../../components/ui/Button';
import { Field } from '../../components/ui/Field';
import { Input, Select, Textarea } from '../../components/ui/Input';
import { FormGrid } from '../../components/ui/FormGrid';
import { useToast } from '../../components/ui/Toast';
import { useRecords } from '../../db/hooks';
import { addRecord } from '../../db/repo';
import type { OrderP } from '../../db/types';
import { listBuyers, listOrders, nextOrderNo } from '../../domain/masters';
import { activeDelivered, orderVersionProblem } from '../../domain/orders';
import { rupeesToPaise, formatINR } from '../../domain/money';
import { uuid, todayIST, addDays } from '../../domain/ids';
import { useT } from '../../i18n';
import { BuyerSheet } from './BuyersPage';
import { useCan } from '../../app/useCan';

/** #24: one form instance per order, so nothing typed for one order is carried into another. */
export default function OrderFormPage() {
  const { id } = useParams();
  return <OrderForm key={id ?? 'new'} id={id} />;
}

function OrderForm({ id }: { id?: string }) {
  const { t } = useT();
  const navigate = useNavigate();
  const toast = useToast();
  const recs = useRecords();
  const existing = useMemo(() => (id ? listOrders(recs).find((o) => o.entityId === id) : undefined), [recs, id]);
  const buyers = useMemo(() => listBuyers(recs), [recs]);
  const allowed = useCan();
  const canSeePrice = allowed('price.view'); // SPEC-M13: the server removes prices for operators while the owner hides them
  const [buyerId, setBuyerId] = useState(''); const [orderNo, setOrderNo] = useState(''); const [design, setDesign] = useState(''); const [size, setSize] = useState('');
  const [qty, setQty] = useState(''); const [dueDate, setDueDate] = useState(addDays(todayIST(), 30)); const [price, setPrice] = useState(''); const [notes, setNotes] = useState('');
  const [receivedOn, setReceivedOn] = useState(todayIST()); const [buyerOpen, setBuyerOpen] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({}); const [busy, setBusy] = useState(false);

  // The suggested number follows the records as they load (they arrive after the first render), until the user types one.
  const [orderNoTyped, setOrderNoTyped] = useState(false);
  const shownOrderNo = existing || orderNoTyped ? orderNo : nextOrderNo(recs);
  // #24: fields the user has not touched follow the order (it may load late, or its price may come back after a
  // refresh); typed fields are kept while records arrive.
  const touch = useSeededFields(existing, (o, free) => {
    if (free('buyerId')) setBuyerId(o.buyerId); if (free('orderNo')) setOrderNo(o.orderNo); if (free('design')) setDesign(o.design);
    if (free('size')) setSize(o.size); if (free('qty')) setQty(String(o.qty)); if (free('dueDate')) setDueDate(o.dueDate);
    if (free('price')) setPrice(o.pricePaise ? String(o.pricePaise / 100) : ''); if (free('notes')) setNotes(o.notes ?? ''); if (free('receivedOn')) setReceivedOn(o.receivedOn);
  });

  const q = Number(qty); const pricePaise = canSeePrice && price.trim() ? rupeesToPaise(Number(price)) : undefined;
  const save = async () => {
    const e: Record<string, string> = {};
    if (!buyerId) e.buyer = t('valid.required');
    if (!shownOrderNo.trim()) e.orderNo = t('valid.required');
    if (!design.trim()) e.design = t('valid.required');
    if (!Number.isInteger(q) || q <= 0) e.qty = t('valid.positive');
    // #44: an edit may not leave the order below what was delivered (the server refuses it too).
    else if (existing && orderVersionProblem(recs, { ...existing, qty: q })) e.qty = t('order.belowDelivered', { n: activeDelivered(recs, existing.entityId) });
    if (!/^\d{4}-\d{2}-\d{2}$/.test(dueDate)) e.dueDate = t('valid.date');
    setErrors(e); if (Object.keys(e).length) return;
    setBusy(true);
    try {
      const o: OrderP = { entityId: existing?.entityId ?? uuid(), buyerId, orderNo: shownOrderNo.trim(), design: design.trim(), size: size.trim(), qty: q, dueDate, pricePaise, notes: notes.trim() || undefined, receivedOn };
      await addRecord<OrderP>('order', o);
      toast.show(t('action.done'), 'success');
      navigate(`/orders/${o.entityId}`, { replace: true });
    } finally { setBusy(false); }
  };

  return (
    <section className="mx-auto max-w-2xl">
      <PageHeader title={existing ? t('order.edit') : t('order.new')} back />
      <Card className="md:p-6">
        <form onSubmit={(e) => { e.preventDefault(); void save(); }}>
          <FormGrid>
            <Field label={t('order.buyer')} required error={errors.buyer} className="lg:col-span-2">
              {({ id, describedBy, invalid }) => (
                <div className="flex gap-2">
                  <Select id={id} value={buyerId} aria-invalid={invalid || undefined} aria-describedby={describedBy} onChange={(e) => { touch('buyerId'); setBuyerId(e.target.value); }} className="flex-1"><option value="">{buyers.length ? '—' : t('order.noBuyer')}</option>{buyers.map((b) => <option key={b.entityId} value={b.entityId}>{b.name}{b.city ? ` · ${b.city}` : ''}</option>)}</Select>
                  <Button type="button" variant="secondary" size="md" onClick={() => setBuyerOpen(true)} aria-label={t('order.newBuyer')}><Plus aria-hidden="true" size={18} /></Button>
                </div>
              )}
            </Field>
            <Field label={t('order.orderNo')} required error={errors.orderNo}>{({ id, describedBy, invalid }) => <Input id={id} value={shownOrderNo} aria-invalid={invalid || undefined} aria-describedby={describedBy} onChange={(e) => { touch('orderNo'); setOrderNo(e.target.value); setOrderNoTyped(true); }} className="num" />}</Field>
            <Field label={t('order.receivedOn')}>{({ id }) => <Input id={id} type="date" value={receivedOn} max={todayIST()} onChange={(e) => { touch('receivedOn'); setReceivedOn(e.target.value); }} className="num" />}</Field>
            <Field label={t('order.design')} required error={errors.design}>{({ id, describedBy, invalid }) => <Input id={id} value={design} aria-invalid={invalid || undefined} aria-describedby={describedBy} onChange={(e) => { touch('design'); setDesign(e.target.value); }} placeholder="Kashan" />}</Field>
            <Field label={t('order.size')}>{({ id }) => <Input id={id} value={size} onChange={(e) => { touch('size'); setSize(e.target.value); }} placeholder="8x10" />}</Field>
            <Field label={t('order.qty')} required error={errors.qty}>{({ id, describedBy, invalid }) => <Input id={id} inputMode="numeric" value={qty} aria-invalid={invalid || undefined} aria-describedby={describedBy} onChange={(e) => { touch('qty'); setQty(e.target.value.replace(/\D/g, '')); }} className="num text-xl" />}</Field>
            <Field label={t('order.dueDate')} required error={errors.dueDate}>{({ id }) => <Input id={id} type="date" value={dueDate} onChange={(e) => { touch('dueDate'); setDueDate(e.target.value); }} className="num" />}</Field>
            {canSeePrice && <Field label={t('order.price')} hint={pricePaise && q ? `${t('common.total')}: ${formatINR(pricePaise * q)}` : t('common.optional')}>{({ id }) => <Input id={id} inputMode="decimal" value={price} onChange={(e) => { touch('price'); setPrice(e.target.value.replace(/[^\d.]/g, '')); }} className="num" />}</Field>}
            <Field label={t('order.notes')} className="lg:col-span-2">{({ id }) => <Textarea id={id} rows={2} value={notes} onChange={(e) => { touch('notes'); setNotes(e.target.value); }} />}</Field>
          </FormGrid>
          <FormActions><Button type="submit" size="xl" disabled={busy}>{t('action.save')}</Button></FormActions>
        </form>
      </Card>
      <BuyerSheet open={buyerOpen} onClose={() => setBuyerOpen(false)} onSaved={(b) => { touch('buyerId'); setBuyerId(b.entityId); }} />
    </section>
  );
}
