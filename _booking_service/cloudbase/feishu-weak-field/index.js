'use strict';

const http = require('node:http');
const {BookingError, createBookingService} = require('./feishu');

const ORIGIN = 'https://zhangchanggenghebut.github.io';
const MAX_BYTES = 4096;

async function readBody(req) {
  if (Number(req.headers['content-length']) > MAX_BYTES) throw new BookingError(413, 'TOO_LARGE');
  const chunks = [];
  let size = 0;
  for await (const chunk of req.iterator({destroyOnReturn: false})) {
    size += chunk.length;
    if (size > MAX_BYTES) throw new BookingError(413, 'TOO_LARGE');
    chunks.push(chunk);
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    throw new BookingError(400, 'INVALID_JSON');
  }
}

function createHandler(options = {}) {
  const createBooking = createBookingService(options);
  const now = options.now || Date.now;
  let windowEnd = 0, attempts = 0;
  return async function handleBooking(req, res) {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Vary', 'Origin');
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    try {
      if (req.headers.origin !== ORIGIN) throw new BookingError(403, 'ORIGIN_DENIED');
      res.setHeader('Access-Control-Allow-Origin', ORIGIN);
      if (req.url !== '/' && req.url !== '/weak-field-bookings') throw new BookingError(404, 'NOT_FOUND');
      if (req.method === 'OPTIONS') {
        res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
        res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
        res.setHeader('Access-Control-Max-Age', '600');
        res.writeHead(204).end();
        return;
      }
      if (req.method !== 'POST') {
        res.setHeader('Allow', 'POST, OPTIONS');
        throw new BookingError(405, 'METHOD_NOT_ALLOWED');
      }
      if ((req.headers['content-type'] || '').split(';')[0].trim().toLowerCase() !== 'application/json') {
        throw new BookingError(415, 'EXPECTED_JSON');
      }
      const at = now();
      if (at >= windowEnd) { windowEnd = at + 60000; attempts = 0; }
      if (++attempts > 30) throw new BookingError(429, 'TRY_LATER');
      const receipt = await createBooking(await readBody(req));
      res.writeHead(200).end(JSON.stringify(receipt));
    } catch (error) {
      req.resume();
      const failure = error instanceof BookingError ? error : new BookingError(503, 'WRITE_UNCONFIRMED');
      if (failure.status === 429) res.setHeader('Retry-After', '60');
      res.writeHead(failure.status).end(JSON.stringify({error: failure.code}));
    }
  };
}

if (require.main === module) {
  http.createServer({requestTimeout: 15000, headersTimeout: 10000}, createHandler()).listen(9000, '0.0.0.0');
}

module.exports = {createHandler};
