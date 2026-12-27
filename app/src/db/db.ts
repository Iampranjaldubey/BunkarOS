import Dexie, { type Table } from 'dexie';
import type { Rec, PhotoRow } from './types';
import { migrateUnitStateTx } from '../sync/state';

export interface MetaRow { key: string; value: unknown; }

/** Local store (IndexedDB via Dexie): append-only records, compressed photos, meta. */
export class BunkarDB extends Dexie {
  records!: Table<Rec, string>;
  photos!: Table<PhotoRow, string>;
  meta!: Table<MetaRow, string>;
  constructor() {
    super('bunkar-mvp');
    const stores = { records: '&id, type, unitId, sync, day, at', photos: '&id, sync', meta: '&key' };
    this.version(1).stores(stores);
    // #24: version 2 keeps the same tables and indexes, so an older app can still open this database (a client
    // rollback; checked in sync/migration.test.ts), and moves the older single sync keys into the active unit's state.
    // The upgrade runs once, inside the browser's version-change transaction: a tab closed part-way leaves version 1
    // and every key untouched, and the next start runs it again. Other tabs of this profile get a version-change
    // event and are closed; when they reopen, their sync is refused by the server (426) until they load this version.
    this.version(2).stores(stores).upgrade(async (tx) => {
      const unit = (await tx.table('meta').get('bunkar.unit'))?.value as { unitId?: string } | undefined;
      if (unit?.unitId) await migrateUnitStateTx({ records: tx.table('records'), meta: tx.table('meta') }, unit.unitId);
    });
  }
}

export const db = new BunkarDB();

export async function getMeta<T>(key: string): Promise<T | undefined> {
  const row = await db.meta.get(key);
  return row?.value as T | undefined;
}
export async function setMeta(key: string, value: unknown): Promise<void> {
  await db.meta.put({ key, value });
}
