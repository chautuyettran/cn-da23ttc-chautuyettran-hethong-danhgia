const vietnamDateFormatter = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Asia/Ho_Chi_Minh',
  day: '2-digit',
  month: '2-digit',
  year: 'numeric'
});

function formatVietnamDate(value) {
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) {
    throw new TypeError('Cannot format an invalid date.');
  }
  const parts = Object.fromEntries(
    vietnamDateFormatter.formatToParts(date).map(({ type, value: part }) => [type, part])
  );
  return `${parts.day}/${parts.month}/${parts.year}`;
}

module.exports = { formatVietnamDate };
