// Social Security claiming math (PLAN §5.7). Amounts are monthly, in today's dollars.

/** SSA full retirement age by birth year (decimal years). */
export function fullRetirementAge(birthYear: number): number {
  if (birthYear <= 1937) return 65;
  if (birthYear <= 1942) return 65 + (2 * (birthYear - 1937)) / 12;
  if (birthYear <= 1954) return 66;
  if (birthYear <= 1959) return 66 + (2 * (birthYear - 1954)) / 12;
  return 67;
}

/**
 * Benefit as a multiple of PIA when claiming at `claimAge`:
 * early −5/9% per month for the first 36 months, −5/12% per month beyond;
 * delayed +2/3% per month (8%/yr) up to age 70.
 */
export function claimFactor(claimAge: number, fra: number): number {
  const age = Math.min(70, Math.max(62, claimAge));
  const months = Math.round((fra - age) * 12);
  if (months > 0) return 1 - (5 / 9 / 100) * Math.min(36, months) - (5 / 12 / 100) * Math.max(0, months - 36);
  return 1 + (2 / 3 / 100) * -months;
}

export function ssMonthly(pia: number, claimAge: number, fra: number): number {
  return pia * claimFactor(claimAge, fra);
}

/**
 * Spousal excess: max(0, 50% × spouse PIA − own PIA), reduced 25/36% per month for the first 36 months
 * before own FRA and 5/12% per month beyond; no delayed credits. `ageAtStart` = own age when the spousal
 * benefit starts (later of own claim and spouse's claim).
 */
export function spousalMonthly(ownPia: number, spousePia: number, ageAtStart: number, fra: number): number {
  const excess = Math.max(0, 0.5 * spousePia - ownPia);
  if (excess === 0) return 0;
  const months = Math.max(0, Math.round((fra - Math.max(62, ageAtStart)) * 12));
  const f = 1 - (25 / 36 / 100) * Math.min(36, months) - (5 / 12 / 100) * Math.max(0, months - 36);
  return excess * f;
}
