/**
 * Devuelve las fechas semanales pendientes hasta el horizonte.
 * Las fechas excluidas por una baja individual nunca vuelven a generarse.
 */
export function getWeeklyOccurrenceDates(
  generatedThrough: string,
  horizon: string,
  excludedDates: readonly string[] = [],
): string[] {
  const excluded = new Set(excludedDates);
  const dates: string[] = [];
  let cursor = generatedThrough;

  while (true) {
    const [year, month, day] = cursor.split('-').map(Number);
    const next = new Date(Date.UTC(year, month - 1, day + 7));
    const nextDate = `${next.getUTCFullYear()}-${String(next.getUTCMonth() + 1).padStart(2, '0')}-${String(next.getUTCDate()).padStart(2, '0')}`;
    if (nextDate > horizon) break;
    cursor = nextDate;
    if (!excluded.has(nextDate)) dates.push(nextDate);
  }

  return dates;
}
