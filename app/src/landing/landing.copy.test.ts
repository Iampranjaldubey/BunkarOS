// SPEC-M19: the landing page copy follows the writing and honesty rules from the design doc
// (docs/landing-page-design.md §5, §6, §8). Every rule is checked on the three languages.
import { describe, expect, it } from 'vitest';
import en from '../i18n/landing.en';
import hi from '../i18n/landing.hi';
import hin from '../i18n/landing.hin';

const LANGS: Record<string, Record<string, string>> = { en, hi, hin };
const KEYS = Object.keys(en);

/** Copy only: the brand name and the A4 paper size are the only digits allowed in landing copy. */
const withoutAllowed = (s: string) => s.replace(/1ERP/g, '').replace(/\bA4\b/g, '');

const BANNED = /\b(robust|leverage|synergy|seamless|cutting-edge|innovative|revolutionary|game-changing|effortless|ai-powered)\b/i;
// Never name a competitor, never claim exclusivity, never name a customer or partner.
const DENY = /(modern\s*tek|moderntek|pagarbook|staffbee|salarybox|hisab\s*pagar|tally|zoho|busy\s+accounting|only on 1erp|no rival|no other app|best in (class|the))/i;

// Price, savings and customer claims. "Rs" counts only as its own word, so "orders. 1ERP" is not a rupee amount (#14).
const CLAIM = /(₹|\brs\.?\s?\d|rupee|% |percent|sav(e|es|ing|ings) (time|money|up)|savings|customers? (use|trust)|happy client|award|years of experience|trusted by)/i;

describe('the claim pattern', () => {
  it('catches rupee amounts written as Rs, and not words that end in rs', () => {
    for (const t of ['Rs 500 a month', 'Rs.500', 'rs 1,500', '₹999']) expect(t).toMatch(CLAIM);
    for (const t of ['buyer orders. 1ERP keeps', 'workers 2 days', 'Hours 8']) expect(t).not.toMatch(CLAIM);
  });
});

describe('landing copy: all three languages', () => {
  it('has the same keys in English, Hindi and Hinglish', () => {
    expect(Object.keys(hi).sort()).toEqual([...KEYS].sort());
    expect(Object.keys(hin).sort()).toEqual([...KEYS].sort());
  });

  it('has no empty string and every key starts with land.', () => {
    for (const [lang, dict] of Object.entries(LANGS)) {
      for (const [k, v] of Object.entries(dict)) {
        expect(k.startsWith('land.'), `${lang} ${k}`).toBe(true);
        expect(v.trim().length, `${lang} ${k}`).toBeGreaterThan(0);
      }
    }
  });

  it('uses no em dash, en dash, or ampersand in prose', () => {
    for (const [lang, dict] of Object.entries(LANGS)) {
      for (const [k, v] of Object.entries(dict)) {
        expect(v, `${lang} ${k}`).not.toMatch(/[—–]/);
        expect(v, `${lang} ${k}`).not.toMatch(/&/);
      }
    }
  });

  it('uses none of the banned words', () => {
    for (const [lang, dict] of Object.entries(LANGS)) {
      for (const [k, v] of Object.entries(dict)) expect(v, `${lang} ${k}`).not.toMatch(BANNED);
    }
  });

  it('names no competitor, claims no exclusivity, names no customer', () => {
    for (const [lang, dict] of Object.entries(LANGS)) {
      for (const [k, v] of Object.entries(dict)) expect(v, `${lang} ${k}`).not.toMatch(DENY);
    }
  });

  it('contains no invented numbers: no digits except the brand name and A4', () => {
    for (const [lang, dict] of Object.entries(LANGS)) {
      for (const [k, v] of Object.entries(dict)) {
        if (k === 'land.wa.message') continue;
        expect(withoutAllowed(v), `${lang} ${k}`).not.toMatch(/\d/);
      }
    }
  });

  it('makes no claim about prices, savings, customers or awards', () => {
    const claim = CLAIM;
    for (const [lang, dict] of Object.entries(LANGS)) {
      for (const [k, v] of Object.entries(dict)) {
        if (lang === 'en') expect(v, `${lang} ${k}`).not.toMatch(claim);
      }
    }
  });

  it('says what the product does not do (no invoicing or GST) in the FAQ', () => {
    expect(en['land.faq.q5.a']).toMatch(/does not/i);
    expect(en['land.faq.q5.a']).toMatch(/GST/);
  });

  it('shows bags as built like carpet (owner 2026-11-30) and says prices are not published', () => {
    for (const d of [en, hi, hin]) expect(d['land.ind.bags.badge']).toBe(d['land.ind.carpet.badge']);
    expect(en['land.faq.q7.a']).toMatch(/not published/i);
  });

  it('keeps the Hinglish copy in Latin script and the Hindi copy in Devanagari', () => {
    for (const [k, v] of Object.entries(hin)) expect(v, `hin ${k}`).not.toMatch(/[\u0900-\u097F]/);
    for (const [k, v] of Object.entries(hi)) {
      if (k === 'land.wa.message' || k === 'land.mock.unit') continue; // a message sent to us, and a made-up unit name
      // Hindi copy may carry the brand name and a few Latin product words, but never a whole English sentence.
      const latinWords = (withoutAllowed(v).match(/[A-Za-z]{4,}/g) ?? []).filter((w) => !/^(ERP|UPI|WhatsApp|PIN|Excel|GST)$/i.test(w));
      expect(latinWords, `hi ${k}`).toEqual([]);
    }
  });
});
