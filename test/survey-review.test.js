const test = require('node:test');
const assert = require('node:assert/strict');
const { summarizeSurveyResponses } = require('../backend/utils/survey-review');

test('survey review suppresses aggregate results below the privacy threshold', () => {
  assert.deepEqual(summarizeSurveyResponses([
    { answers: [{ question_id: 'rating', text: 'Rating', score: 5 }] }
  ], 2), { suppressed: true, minimumResponses: 2 });
});

test('survey review aggregates ratings without exposing written responses', () => {
  const result = summarizeSurveyResponses([
    { answers: [
      { question_id: 'rating', text: 'Clarity', score: 4 },
      { question_id: 'comment', text: 'Comment', response_text: 'private comment' }
    ] },
    { answers: [{ question_id: 'rating', text: 'Clarity', score: 2 }] }
  ], 2);

  assert.equal(result.suppressed, false);
  assert.equal(result.responses, 2);
  assert.deepEqual(result.questions, [{
    id: 'rating',
    text: 'Clarity',
    answerCount: 2,
    distribution: [0, 1, 0, 1, 0],
    average: 3
  }]);
});
