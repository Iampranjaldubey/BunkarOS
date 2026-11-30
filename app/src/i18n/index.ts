import { createContext, createElement, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import type { Lang } from '../db/types';
import baseHi from './hi';

type Dict = Record<string, string>;

// Hindi (default) ships in the main bundle; Hinglish and English are lazy chunks.
// Feature dictionaries: src/i18n/<feature>.{hi,hin,en}.ts — merged automatically.
const featureHi = import.meta.glob<{ default: Dict }>('./*.hi.ts', { eager: true });
const featureHinLoaders = import.meta.glob<{ default: Dict }>('./*.hin.ts');
const featureEnLoaders = import.meta.glob<{ default: Dict }>('./*.en.ts');

function merge(base: Dict, mods: Record<string, { default: Dict }>): Dict {
  const out: Dict = { ...base };
  for (const mod of Object.values(mods)) Object.assign(out, mod.default);
  return out;
}

const DICTS: Partial<Record<Lang, Dict>> = { hi: merge(baseHi as Dict, featureHi) };
const loading: Partial<Record<Lang, Promise<Dict>>> = {};

async function loadLang(lang: Lang): Promise<Dict> {
  const have = DICTS[lang];
  if (have) return have;
  if (!loading[lang]) {
    loading[lang] = (async () => {
      const loaders = lang === 'en' ? featureEnLoaders : featureHinLoaders;
      const [{ default: base }, ...mods] = await Promise.all([
        lang === 'en' ? import('./en') : import('./hin'),
        ...Object.values(loaders).map((load) => load()),
      ]);
      const modMap: Record<string, { default: Dict }> = {};
      mods.forEach((m, i) => { modMap[String(i)] = m; });
      const dict = merge(base as Dict, modMap);
      DICTS[lang] = dict;
      return dict;
    })();
  }
  return loading[lang]!;
}

function dictFor(lang: Lang): Dict { return DICTS[lang] ?? DICTS.hi!; }

const LANG_KEY = 'bunkar.lang';
export const LANGS: Lang[] = ['hi', 'hin', 'en'];
export const LANG_LABEL: Record<Lang, string> = { hi: 'हिंदी', hin: 'Hinglish', en: 'EN' };

/** The language this device chose (hi, hin or en), or null when it never chose one. */
export function getStoredLang(): Lang | null {
  try {
    const s = localStorage.getItem(LANG_KEY);
    return s === 'en' || s === 'hin' || s === 'hi' ? s : null;
  } catch { return null; }
}

export function getLang(): Lang {
  const s = getStoredLang();
  return s === 'en' || s === 'hin' ? s : 'hi';
}

function interpolate(str: string, vars?: Record<string, string | number>): string {
  if (!vars) return str;
  return str.replace(/\{(\w+)\}/g, (_, k: string) => (k in vars ? String(vars[k]) : `{${k}}`));
}

// SPEC-M18: the organisation's industry pack can override words (bags: बैग instead of कालीन). Set from the sync `org`.
type PackWords = Partial<Record<Lang, Dict>>;
let packWords: PackWords = {};
let packId = 'carpet';
const packListeners = new Set<() => void>();
export function setPackWords(id: string, words: PackWords): void {
  if (id === packId) return;
  packId = id; packWords = words;
  for (const l of packListeners) l();
}
export function translate(lang: Lang, key: string, vars?: Record<string, string | number>): string {
  const own = packWords[lang]?.[key];
  if (own !== undefined) return interpolate(own, vars);
  const raw = dictFor(lang)[key] ?? DICTS.hi![key] ?? key;
  return interpolate(raw, vars);
}
/** Module-level translate for non-component code. */
export function t(key: string, vars?: Record<string, string | number>): string {
  return translate(getLang(), key, vars);
}

interface LangContextValue {
  lang: Lang;
  setLang: (l: Lang) => void;
  /** Shows `l` while this device has no saved choice, without saving it (the landing page: English; the app: Hindi). */
  setFallbackLang: (l: Lang) => void;
  t: (key: string, vars?: Record<string, string | number>) => string;
}
const LangContext = createContext<LangContextValue | null>(null);

/**
 * `defaultLang` is used only when this device never chose a language, and is not saved: the public landing page
 * opens in English, while the app stays Hindi-first for a munshi who opens it directly.
 */
export function LangProvider({ children, defaultLang }: { children: ReactNode; defaultLang?: Lang }) {
  const [lang, setLangState] = useState<Lang>(() => getStoredLang() ?? defaultLang ?? 'hi');
  const [ready, setReady] = useState<boolean>(() => Boolean(DICTS[getStoredLang() ?? defaultLang ?? 'hi']));
  const [pack, setPack] = useState(packId);
  useEffect(() => { const on = () => setPack(packId); packListeners.add(on); return () => { packListeners.delete(on); }; }, []);

  useEffect(() => {
    document.documentElement.lang = lang === 'hin' ? 'hi-Latn' : lang;
    if (!DICTS[lang]) void loadLang(lang).then(() => setReady(true));
  }, [lang]);

  const setLang = useCallback((l: Lang) => {
    try { localStorage.setItem(LANG_KEY, l); } catch { /* private mode */ }
    document.documentElement.lang = l === 'hin' ? 'hi-Latn' : l;
    if (!DICTS[l]) void loadLang(l).then(() => { setReady(true); setLangState(l); });
    else setLangState(l);
  }, []);

  const setFallbackLang = useCallback((l: Lang) => {
    if (getStoredLang()) return; // the device chose a language: keep it
    if (!DICTS[l]) void loadLang(l).then(() => { if (!getStoredLang()) setLangState(l); });
    else setLangState(l);
  }, []);

  // `pack` is in the deps so every screen re-renders with the industry's words when the org arrives.
  const value = useMemo<LangContextValue>(() => ({ lang, setLang, setFallbackLang, t: (key, vars) => translate(lang, key, vars) }), [lang, setLang, setFallbackLang, pack]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!ready) return null;
  return createElement(LangContext.Provider, { value }, children);
}

export function useT(): LangContextValue {
  const ctx = useContext(LangContext);
  if (!ctx) {
    const lang = getLang();
    return { lang, setLang: () => {}, setFallbackLang: () => {}, t: (key, vars) => translate(lang, key, vars) };
  }
  return ctx;
}

export function setLang(l: Lang): void {
  try { localStorage.setItem(LANG_KEY, l); } catch { /* ignore */ }
  document.documentElement.lang = l === 'hin' ? 'hi-Latn' : l;
  void loadLang(l);
}
