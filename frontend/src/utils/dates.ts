/** Clears an end date (due date, valid until) that would fall before its start date. */
export function clampEndDate(endDate: string, startDate: string): string {
  return endDate && startDate && endDate < startDate ? '' : endDate;
}
