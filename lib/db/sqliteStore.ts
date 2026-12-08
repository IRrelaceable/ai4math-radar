import { SeedStore } from './seedStore';
import { getRadarDatabase } from './sqlite';

/** The existing query/presentation semantics over SQLite's persisted record layers. */
export class SQLiteStore extends SeedStore {
  constructor() {
    const db = getRadarDatabase();
    if (!db) throw new Error('SQLite archive missing; run npm run db:migrate');
    super(db.records('seed'));
  }
}
