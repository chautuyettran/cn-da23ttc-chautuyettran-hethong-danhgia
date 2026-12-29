const test = require('node:test');
const assert = require('node:assert/strict');
const catalog = require('../database/tvu-course-question-sets.json');

test('TVU course question catalog defines ten reusable twenty-question sets', () => {
  assert.equal(catalog.sets.length, 10);
  assert.equal(new Set(catalog.sets.map((set) => set.code)).size, catalog.sets.length);
  assert.equal(catalog.core_questions.length, 15);
  assert.equal(catalog.core_questions.filter((question) => question.is_required).length, 10);
  assert.equal(catalog.core_questions.filter((question) => !question.is_required).length, 5);
  assert.equal(catalog.core_questions.filter((question) =>
    question.question_type === 'likert').length, 15);
});

test('each question set has 3 optional course text prompts and 2 optional lecturer text prompts', () => {
  catalog.sets.forEach((set) => {
    assert.equal(set.course_questions.length, 2);
    assert.equal(set.lecturer_questions.length, 2);
    const questions = [
      ...catalog.core_questions,
      catalog.shared_course_question,
      ...set.course_questions.map((question) => ({
        ...question, question_type: 'text', is_required: false
      })),
      ...set.lecturer_questions.map((question) => ({
        ...question, question_type: 'text', is_required: false
      }))
    ];
    assert.equal(questions.length, 20);
    assert.equal(new Set(questions.map((question) => question.text)).size, 20);
    assert.equal(questions.filter((question) => question.is_required).length, 10);
    assert.equal(questions.filter((question) => question.question_type === 'text').length, 5);
  });
});

test('specialized prompts have unique text so reusable sets do not overwrite bank questions', () => {
  const specialized = catalog.sets.flatMap((set) => [
    ...set.course_questions,
    ...set.lecturer_questions
  ]);
  const shared = new Set([
    ...catalog.core_questions.map((question) => question.text),
    catalog.shared_course_question.text
  ]);
  assert.equal(new Set(specialized.map((question) => question.text)).size, specialized.length);
  assert.ok(specialized.every((question) => !shared.has(question.text)));
});
