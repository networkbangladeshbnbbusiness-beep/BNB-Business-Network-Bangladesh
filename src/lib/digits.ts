export type Language = 'bn' | 'en';

const BANGLA_DIGIT_MAP: Record<string, string> = {
  '০': '0',
  '১': '1',
  '২': '2',
  '৩': '3',
  '৪': '4',
  '৫': '5',
  '৬': '6',
  '৭': '7',
  '৮': '8',
  '৯': '9'
};

/**
 * Normalizes any Bangla digits (০-৯) to standard English digits (0-9).
 * System rule: All digits across the entire app must always render as 0-9.
 */
export function toEnglishDigits(input: string | number | null | undefined): string {
  if (input === null || input === undefined) return '';
  return String(input).replace(/[০-৯]/g, (d) => BANGLA_DIGIT_MAP[d] ?? d);
}
