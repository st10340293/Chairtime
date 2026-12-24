import { test } from 'node:test';
import assert from 'node:assert/strict';
import { normalisePhone } from '../src/phone.js';

test('local format with spaces', () => {
  assert.equal(normalisePhone('082 123 4567'), '+27821234567');
});

test('international formats', () => {
  assert.equal(normalisePhone('+27 82 123 4567'), '+27821234567');
  assert.equal(normalisePhone('27821234567'), '+27821234567');
  assert.equal(normalisePhone('0027821234567'), '+27821234567');
});

test('dashes and brackets stripped', () => {
  assert.equal(normalisePhone('(082) 123-4567'), '+27821234567');
});

test('rejects bad input', () => {
  for (const bad of ['', '12345', '0821234', '082123456789', '+44 7911 123456', 'abcdefghij', null, undefined, 821234567]) {
    assert.equal(normalisePhone(bad), null, String(bad));
  }
});
