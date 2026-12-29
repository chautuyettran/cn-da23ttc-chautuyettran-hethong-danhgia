function summarizeSurveyResponses(evaluations, minimumResponses) {
  if (evaluations.length < minimumResponses) {
    return { suppressed: true, minimumResponses };
  }

  const questions = new Map();
  for (const evaluation of evaluations) {
    for (const answer of evaluation.answers || []) {
      if (!Number.isInteger(answer.score) || answer.score < 1 || answer.score > 5) continue;
      const id = String(answer.question_id || answer.text);
      const question = questions.get(id) || {
        id,
        text: answer.text,
        total: 0,
        answerCount: 0,
        distribution: [0, 0, 0, 0, 0]
      };
      question.total += answer.score;
      question.answerCount += 1;
      question.distribution[answer.score - 1] += 1;
      questions.set(id, question);
    }
  }

  return {
    suppressed: false,
    minimumResponses,
    responses: evaluations.length,
    questions: [...questions.values()].map(({ total, ...question }) => ({
      ...question,
      average: Number((total / question.answerCount).toFixed(2))
    }))
  };
}

module.exports = { summarizeSurveyResponses };
