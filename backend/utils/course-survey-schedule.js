function isValidCourseSurveySchedule(data) {
  const startsAt = data.survey_starts_at;
  const endsAt = data.survey_ends_at;
  const noStart = startsAt === null || startsAt === undefined;
  const noEnd = endsAt === null || endsAt === undefined;
  if (noStart && noEnd) return true;
  if (noStart || noEnd) return false;
  return new Date(startsAt) < new Date(endsAt);
}

module.exports = { isValidCourseSurveySchedule };
