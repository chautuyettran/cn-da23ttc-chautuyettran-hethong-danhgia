const test = require('node:test');
const assert = require('node:assert/strict');
const majors = require('../database/tvu-undergraduate-majors.json');
const questions = require('../database/tvu-course-question-bank.json');

test('TVU undergraduate catalog includes coded and uncoded majors with visibility state', () => {
  assert.equal(majors.length, 54);
  const codedMajors = majors.filter((major) => major.code);
  assert.equal(new Set(codedMajors.map((major) => major.code)).size, codedMajors.length);
  assert.ok(codedMajors.every((major) => /^\d{7}$/.test(major.code)));
  assert.ok(majors.some((major) => major.code === null));
  assert.ok(majors.some((major) => !major.is_active));
  assert.ok(majors.every((major) => major.title && major.faculty &&
    typeof major.is_active === 'boolean'));
});

test('course question bank contains eight required ratings and optional written feedback', () => {
  assert.equal(questions.length, 9);
  assert.equal(questions.filter((question) =>
    question.question_type === 'likert' && question.is_required).length, 8);
  assert.equal(questions.filter((question) =>
    question.question_type === 'text' && !question.is_required).length, 1);
  assert.ok(questions.every((question) =>
    question.text && question.category && question.is_active));
});
