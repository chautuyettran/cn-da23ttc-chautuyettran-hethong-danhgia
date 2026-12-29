const test = require('node:test');
const assert = require('node:assert/strict');
const { isSurveyOpen, isSurveyReviewAvailable } = require('../backend/utils/survey-status');

const now = new Date('2026-12-26T12:00:00.000Z');

test('a survey automatically opens inside its schedule unless an administrator closed it', () => {
  const schedule = {
    starts_at: new Date('2026-12-26T11:00:00.000Z'),
    ends_at: new Date('2026-12-26T13:00:00.000Z')
  };

  assert.equal(isSurveyOpen({ ...schedule, status: 'draft' }, now), true);
  assert.equal(isSurveyOpen({ ...schedule, status: 'open' }, now), true);
  assert.equal(isSurveyOpen({ ...schedule, status: 'closed' }, now), false);
});

test('a survey is closed to submissions outside its schedule and reviewable when closed or expired', () => {
  assert.equal(isSurveyOpen({
    status: 'draft',
    starts_at: new Date('2026-12-26T13:00:00.000Z'),
    ends_at: new Date('2026-12-26T14:00:00.000Z')
  }, now), false);
  assert.equal(isSurveyReviewAvailable({
    status: 'draft',
    ends_at: new Date('2026-12-26T11:00:00.000Z')
  }, now), true);
  assert.equal(isSurveyReviewAvailable({
    status: 'closed',
    ends_at: new Date('2026-12-26T13:00:00.000Z')
  }, now), true);
});
