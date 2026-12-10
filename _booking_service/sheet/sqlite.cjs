'use strict';
const {DatabaseSync} = require('node:sqlite');
const fs = require('node:fs');
const path = require('node:path');

function contains(directory, file) {
  const rel = path.relative(directory, file);
  return rel === '' || (!path.isAbsolute(rel) && rel !== '..' && !rel.startsWith('..' + path.sep));
}

// Small indexed document adapter for the existing booking rules and their importer.
function predicate(clause, values) {
  return {clause, values, and(next) {
    return predicate(clause + ' AND ' + next.clause, [...values, ...next.values]);
  }};
}

function openStore(dataDir, webDir) {
  if (!dataDir || !path.isAbsolute(dataDir)) throw Error('Set BOOKING_DATA_DIR to an absolute private directory.');
  if (webDir && contains(fs.realpathSync(webDir), path.resolve(dataDir))) throw Error('Use a data directory outside the public build.');
  fs.mkdirSync(dataDir, {recursive:true, mode:0o700});
  const dir = fs.realpathSync(dataDir);
  if (webDir && contains(fs.realpathSync(webDir), dir)) throw Error('Use a data directory outside the public build.');
  if (fs.statSync(dir).mode & 0o077) throw Error('Give the service a dedicated private data directory with mode 0700.');
  const file = path.join(dir, 'bookings.sqlite');
  const db = new DatabaseSync(file);
  db.exec('PRAGMA busy_timeout=5000; PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL');
  db.exec('CREATE TABLE IF NOT EXISTS docs (bucket TEXT NOT NULL, id TEXT NOT NULL, body TEXT NOT NULL, PRIMARY KEY (bucket,id)) WITHOUT ROWID');
  const upsert = db.prepare('INSERT INTO docs (bucket,id,body) VALUES (?,?,?) ON CONFLICT(bucket,id) DO UPDATE SET body=excluded.body');
  const remove = db.prepare('DELETE FROM docs WHERE bucket=? AND id=?');
  const count = db.prepare('SELECT count(*) AS total FROM docs WHERE bucket=?');
  function collection(bucket) {
    return {
      doc(id) {
        return {
          set(value) {upsert.run(bucket,id,JSON.stringify(value));return {};},
          remove() {remove.run(bucket,id);return {};}
        };
      },
      count() {return count.get(bucket);},
      where({_id: filter}) {
        let limit = 100;
        return {
          limit(value) {limit=value;return this;},
          orderBy(field, order) {
            if (field !== '_id' || order !== 'asc') throw Error('Unsupported document order.');
            return this;
          },
          get() {
            const query=db.prepare('SELECT id,body FROM docs WHERE bucket=? AND '+filter.clause+' ORDER BY id LIMIT ?');
            const rows=query.all(bucket,...filter.values,limit);
            return {data:rows.map(row=>({...JSON.parse(row.body),_id:row.id}))};
          }
        };
      }
    };
  }
  return {
    collection,
    command: {
      in(values) {return predicate('id IN (' + values.map(()=>'?').join(',') + ')', values);},
      gt(value) {return predicate('id > ?', [value]);},
      gte(value) {return predicate('id >= ?', [value]);},
      lte(value) {return predicate('id <= ?', [value]);}
    },
    async runTransaction(fn) {
      db.exec('BEGIN IMMEDIATE');
      try {
        const result=await fn({collection});
        db.exec('COMMIT');
        return result;
      } catch (error) {
        db.exec('ROLLBACK');
        throw error;
      }
    },
    close() {db.close();}
  };
}
module.exports={openStore,contains};
