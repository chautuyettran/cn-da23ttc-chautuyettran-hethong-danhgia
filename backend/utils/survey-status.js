function isSurveyOpen(period, now = new Date()) {
  return period.status !== 'closed' &&
    new Date(period.starts_at) <= now && new Date(period.ends_at) >= now;
}

function isSurveyReviewAvailable(period, now = new Date()) {
  return period.status === 'closed' || new Date(period.ends_at) < now;
}

module.exports = { isSurveyOpen, isSurveyReviewAvailable };
