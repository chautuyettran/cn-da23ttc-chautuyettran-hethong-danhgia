const test = require('node:test');
const assert = require('node:assert/strict');
const { isValidCourseSurveySchedule } = require('../backend/utils/course-survey-schedule');

test('course survey schedule accepts a fully unset time range', () => {
  assert.equal(isValidCourseSurveySchedule({}), true);
  assert.equal(isValidCourseSurveySchedule({
    survey_starts_at: null,
    survey_ends_at: null
  }), true);
});

test('course survey schedule requires both endpoints and an increasing range', () => {
  assert.equal(isValidCourseSurveySchedule({
    survey_starts_at: '2026-12-01T08:00:00.000Z'
  }), false);
  assert.equal(isValidCourseSurveySchedule({
    survey_ends_at: '2026-12-01T08:00:00.000Z'
  }), false);
  assert.equal(isValidCourseSurveySchedule({
    survey_starts_at: '2026-12-02T08:00:00.000Z',
    survey_ends_at: '2026-12-01T08:00:00.000Z'
  }), false);
  assert.equal(isValidCourseSurveySchedule({
    survey_starts_at: '2026-12-01T08:00:00.000Z',
    survey_ends_at: '2026-12-02T08:00:00.000Z'
  }), true);
});
