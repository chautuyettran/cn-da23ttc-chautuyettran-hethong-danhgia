const test = require('node:test');
const assert = require('node:assert/strict');
const courses = require('../database/tvu-information-technology-courses.json');

test('bundled TVU IT course catalog has 59 complete, unique course codes', () => {
  assert.equal(courses.length, 59);
  assert.equal(new Set(courses.map((course) => course.code)).size, courses.length);
  courses.forEach((course) => {
    assert.equal(typeof course.code, 'string');
    assert.ok(course.code.length > 0 && course.code.length <= 30);
    assert.ok(course.title.length > 0 && course.title.length <= 150);
  });
});
