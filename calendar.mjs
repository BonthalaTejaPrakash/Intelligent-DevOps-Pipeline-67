export function localDateKey(date) {
  return [date.getFullYear(), date.getMonth() + 1, date.getDate()].map((part, index) => String(part).padStart(index ? 2 : 4, '0')).join('-');
}

export function calendarWindow(anchor, view) {
  const first = new Date(anchor + 'T00:00:00');
  if (view === 'month') first.setDate(1);
  if (view === 'week') first.setDate(first.getDate() - first.getDay());
  const end = new Date(first);
  if (view === 'month') end.setMonth(end.getMonth() + 1);
  else end.setDate(end.getDate() + (view === 'week' ? 7 : 1));
  const dates = [];
  for (const d = new Date(first); d < end; d.setDate(d.getDate() + 1)) dates.push(localDateKey(d));
  return { first, end, dates };
}
