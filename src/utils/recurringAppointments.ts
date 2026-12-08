/**
 * Devuelve todas las fechas semanales pendientes hasta el horizonte.
 * El llamador decide cuáles omitir por exclusión o por existir ya.
 */
export function getWeeklyOccurrenceDates(
  generatedThrough: string,
  horizon: string,
): string[] {
  const dates: string[] = [];
  let cursor = generatedThrough;

  while (true) {
    const [year, month, day] = cursor.split('-').map(Number);
    const next = new Date(Date.UTC(year, month - 1, day + 7));
    const nextDate = `${next.getUTCFullYear()}-${String(next.getUTCMonth() + 1).padStart(2, '0')}-${String(next.getUTCDate()).padStart(2, '0')}`;
    if (nextDate > horizon) break;
    cursor = nextDate;
    dates.push(nextDate);
  }

  return dates;
}

/** A date manually deleted from a recurring series must stay deleted. */
export function isRecurringDateExcluded(date: string, excludedDates: readonly string[] = []): boolean {
  return excludedDates.includes(date);
}
