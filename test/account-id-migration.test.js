const test = require('node:test');
const assert = require('node:assert/strict');
const { migratedAvatarFilename } = require('../backend/scripts/migrate-mysql');

test('account ID migration updates owned avatar filenames without changing their image IDs', () => {
  const imageId = 'c0ffee00-1234-5678-9abc-1234567890ab';
  assert.equal(
    migratedAvatarFilename({
      id: '0123456789abcdef01234567',
      role: 'student',
      avatar_filename: `student-0123456789abcdef01234567-${imageId}.webp`
    }, '000000042'),
    `student-000000042-${imageId}.webp`
  );
});

test('account ID migration leaves empty or unsafe avatar filenames unchanged', () => {
  assert.equal(migratedAvatarFilename({ id: '000000001', role: 'student', avatar_filename: '' }, '000000001'), '');
  assert.equal(
    migratedAvatarFilename({
      id: '0123456789abcdef01234567',
      role: 'student',
      avatar_filename: '../outside.webp'
    }, '000000002'),
    '../outside.webp'
  );
});
