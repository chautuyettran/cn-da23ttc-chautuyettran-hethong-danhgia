const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { formatVietnamDate } = require('../backend/utils/date-format');

const source = fs.readFileSync(path.join(__dirname, '..', 'js', 'app.js'), 'utf8');
const browser = {
  window: {},
  document: { addEventListener() {} },
  FormData: class FormData {}
};
vm.runInNewContext(source, browser);
const { formatDate, formatDateTime, parseDateInput, parseDateTimeInput } = browser.window.App;

test('dates are displayed with zero-padded day/month/year regardless of browser locale', () => {
  assert.equal(formatDate('2026-12-07T12:00:00'), '07/12/2026');
  assert.equal(formatDateTime('2026-12-07T09:05:00'), '07/12/2026 09:05');
  assert.equal(formatDateTime(''), '');
});

test('dd/mm/yyyy and dd/mm/yyyy HH:mm values are validated and normalized', () => {
  assert.equal(parseDateInput('07/12/2026'), '2026-12-07');
  assert.equal(parseDateInput('31/02/2026'), null);
  assert.equal(
    formatDateTime(parseDateTimeInput('07/12/2026 09:05')),
    '07/12/2026 09:05'
  );
  assert.equal(parseDateTimeInput('07/12/2026 25:05'), null);
});

test('exported dates use the Vietnam calendar day in dd/mm/yyyy format', () => {
  assert.equal(formatVietnamDate('2026-12-26T18:00:00.000Z'), '27/12/2026');
});
