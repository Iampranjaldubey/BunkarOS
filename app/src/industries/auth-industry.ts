// SPEC-M20 §3: the industry whose look setup and login show, before anyone is inside an organisation.
import { PACKS, type IndustryId } from './index';

const isPack = (id: string | null | undefined): id is IndustryId => typeof id === 'string' && Object.hasOwn(PACKS, id);

/**
 * First match wins: the unit this device belongs to (it cannot be wrong), the invite being opened,
 * the choice from the landing page's chooser. Null means the neutral 1ERP look.
 */
export function authIndustry(src: { unit?: string | null; invite?: string | null; chosen?: string | null }): IndustryId | null {
  for (const id of [src.unit, src.invite, src.chosen]) if (isPack(id)) return id;
  return null;
}

/** `?industry=` from the chooser, or undefined when missing or unknown. */
export function industryFromQuery(search: string): IndustryId | undefined {
  const id = new URLSearchParams(search).get('industry');
  return isPack(id) ? id : undefined;
}

/** The industries the chooser offers: every one that has a pack. */
export const CHOOSER_INDUSTRIES = Object.keys(PACKS) as IndustryId[];
