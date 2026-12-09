const sql = require('mssql');
require('dotenv').config();

// SQL Express named-instance support:
// Set DB_SERVER=localhost and DB_INSTANCE=SQLEXPRESS, leave DB_PORT empty.
// For a fixed TCP port instead, set DB_SERVER=127.0.0.1, DB_PORT=1433 and leave DB_INSTANCE empty.
const instanceName = process.env.DB_INSTANCE?.trim();
const portValue = process.env.DB_PORT?.trim();
const config = {
  user: process.env.DB_USER,
  password: process.env.DB_PASSWORD,
  server: process.env.DB_SERVER || 'localhost',
  ...(portValue ? { port: Number(portValue) } : {}),
  database: process.env.DB_NAME || 'RestaurantDB',
  options: {
    ...(instanceName ? { instanceName } : {}),
    encrypt: String(process.env.DB_ENCRYPT).toLowerCase() === 'true',
    trustServerCertificate: String(process.env.DB_TRUST_CERT).toLowerCase() === 'true',
    enableArithAbort: true
  },
  pool: { max: 15, min: 0, idleTimeoutMillis: 30000 },
  requestTimeout: 30000,
  connectionTimeout: 15000
};

let pool;
async function getPool() {
  if (pool?.connected) return pool;
  pool = await new sql.ConnectionPool(config).connect();
  pool.on('error', e => console.error('SQL pool error:', e));
  return pool;
}
async function query(text, params = {}) {
  const p = await getPool();
  const r = p.request();
  for (const [k, v] of Object.entries(params)) r.input(k, v);
  return r.query(text);
}
async function execProc(name, params = {}) {
  const p = await getPool();
  const r = p.request();
  for (const [k, v] of Object.entries(params)) {
    if (v && typeof v === 'object' && v.type) r.input(k, v.type, v.value);
    else r.input(k, v);
  }
  return r.execute(name);
}
module.exports = { sql, getPool, query, execProc };
