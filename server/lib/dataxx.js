import mysql from 'mysql2/promise';
import config from '../config.js';
import { fail } from './errors.js';

let pool;

function getPool() {
  if (!config.dataxx.dsn) {
    fail(503, 'Encrypted wallet storage is unavailable.', { code: 'DATAXX_NOT_CONFIGURED' });
  }
  if (!pool) {
    pool = mysql.createPool({
      uri: config.dataxx.dsn,
      connectionLimit: config.dataxx.connectionLimit,
      waitForConnections: true,
      enableKeepAlive: false,
      connectTimeout: config.dataxx.queryTimeoutMs,
      multipleStatements: false,
    });
  }
  return pool;
}

export async function queryDataxx(sql, values = []) {
  try {
    const [rows] = await getPool().query({ sql, timeout: config.dataxx.queryTimeoutMs }, values);
    return rows;
  } catch (error) {
    if (error.status) throw error;
    console.error('DataXX operation failed.', { code: error.code || 'DATAXX_OPERATION_FAILED' });
    fail(503, 'Encrypted wallet storage operation failed.', { code: 'DATAXX_OPERATION_FAILED' });
  }
}

export async function closeDataxx() {
  const active = pool;
  pool = undefined;
  if (active) await active.end();
}
