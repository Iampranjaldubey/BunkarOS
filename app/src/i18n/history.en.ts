// Sprint 3 (#30–#33): past months keep their figures. Hindi and Hinglish need proofreading by a person (#9).
const en: Record<string, string> = {
  'history.period_locked': 'Not saved: this change would alter a locked month. Unlock the month on the wage sheet first.',
  'history.unit_locked': 'Not saved: this item already has stock entries, so its unit cannot change. Make a new item instead.',
  'reject.unit_locked': 'The unit cannot change after stock entries; the entry was not saved',
  'worker.rateFromMonth': 'A new rate applies from this month. Earlier months keep their rate.',
  'rules.fromMonth': 'Changes apply from this month. Earlier months keep their rules.',
  'stock.unitLocked': 'The unit is fixed because this item has stock entries.',
  'history.fallback': 'No pay rules were recorded for this month, so these figures use the rules first recorded on {day}. They are not checked: the owner should review them before paying.',
  'history.ownerPays': 'Only the owner can pay this month.',
  'history.owner_review': 'Not saved: this month uses fallback rules, so only the owner can pay it after checking.',
  'reject.owner_review': 'This month needs a review by the owner; the entry was not saved',
  'wp.fallback': 'Estimate only: the owner has not yet checked the rules for this month.',
};
export default en;
