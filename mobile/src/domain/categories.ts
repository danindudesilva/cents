/**
 * The 13 fixed categories (SPEC §2). Store and send the code, never the label or the position
 * (ADR-005).
 */
export const CATEGORIES = [
  { code: 'FOOD_GROCERIES', label: 'Food & Groceries' },
  { code: 'TRANSPORT', label: 'Transport' },
  { code: 'HOUSING_RENT', label: 'Housing & Rent' },
  { code: 'ELECTRICITY', label: 'Electricity' },
  { code: 'WATER', label: 'Water' },
  { code: 'INTERNET', label: 'Internet' },
  { code: 'PHONE', label: 'Phone' },
  { code: 'HEALTH_WELLNESS', label: 'Health & Wellness' },
  { code: 'MEDICINE', label: 'Medicine' },
  { code: 'EDUCATION', label: 'Education' },
  { code: 'HOUSEHOLD', label: 'Household' },
  { code: 'ENTERTAINMENT', label: 'Entertainment' },
  { code: 'OTHER', label: 'Other' },
] as const;

export type CategoryCode = (typeof CATEGORIES)[number]['code'];

export function categoryLabel(code: CategoryCode): string {
  return CATEGORIES.find((category) => category.code === code)!.label;
}
