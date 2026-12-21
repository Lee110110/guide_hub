import { openDb } from './db.js';
import { config } from './config.js';

const db = openDb(config.dbFile + '.debug2');
const cols = db.prepare('PRAGMA table_info(users)').all() as any[];
console.log('users columns:', cols.map(c => c.name).join(', '));
db.close();
