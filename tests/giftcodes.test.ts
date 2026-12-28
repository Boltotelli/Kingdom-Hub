import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseGiftCodes, readAnswer, signedText } from '../src/lib/giftcodes.ts';

const now = Date.parse('2027-01-01T00:00:00Z');

test('code list: known shapes, only codes that still work', () => {
  const rows = [
    { code: 'NEW1', expiresAt: '2027-01-05T00:00:00Z' }, { code: 'NEW1' }, { code: 'OPEN', expiresAt: null },
    { code: 'OLD', expiresAt: '2026-12-31T00:00:00Z' }, { code: 'OFF', isActive: false }, { code: 'bad code' }, { code: "x';--" }, null,
  ];
  for (const body of [{ data: { giftCodes: rows } }, { data: rows }, { codes: rows }, rows]) {
    assert.deepEqual(parseGiftCodes(body, now).map((r) => r.code), ['NEW1', 'OPEN']);
  }
  assert.deepEqual(parseGiftCodes({ data: { giftCodes: [] } }, now), []);
  for (const body of [null, {}, { data: {} }, '<html>', { codes: [{ name: 'X' }] }]) assert.throws(() => parseGiftCodes(body, now), /unknown format/);
});

test('answers of the redemption page', () => {
  const read = (err_code: unknown, msg = '') => readAnswer(200, null, { err_code, msg }).outcome;
  const table: [number, string][] = [[20000, 'sent'], [40008, 'already_redeemed'], [40011, 'not_eligible'], [40017, 'not_eligible'], [40006, 'not_eligible'],
    [40020, 'failed'], [40005, 'used_up'], [40007, 'expired'], [40014, 'invalid'], [40019, 'retry']];
  for (const [code, outcome] of table) assert.equal(read(code), outcome, String(code));
  assert.equal(read(40014, 'TIMEOUT RETRY.'), 'retry');
  assert.deepEqual([readAnswer(429, '120', null), readAnswer(502, null, null)].map((a) => [a.outcome, a.wait]), [['retry', 120], ['retry', 60]]);
  // Something nobody knows, such as a wrong signature, waits long instead of using up every job.
  for (const body of [null, {}, { err_code: '', msg: 'Sign Error' }, { err_code: 49999 }]) assert.deepEqual([readAnswer(200, null, body).outcome, readAnswer(200, null, body).wait], ['retry', 900]);
});

test('the signed text keeps its order', () => {
  assert.equal(signedText('ABC', 5, 1129, 1700000000), 'cdk=ABC&fid=5&kid=1129&time=1700000000');
});
