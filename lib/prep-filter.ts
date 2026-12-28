// The meals picked on the Prep page: all of the day's slots except the ones turned off, which the server leaves out
// (lib/prep-week.ts). No database here, so the web page's client code can use it.
// The web's cookie for the meals turned off on this browser.
export const SKIP_COOKIE = "cauldron_prep_skip";

export const skippedValue = (skipped: string[]) => skipped.map(encodeURIComponent).join(",");

export function parseSkipped(value: string | undefined): string[] {
  try {
    return (value ?? "").split(",").filter(Boolean).map(decodeURIComponent);
  } catch {
    return [];
  }
}

export const toggleMeal = (skipped: string[], meal: string) => (skipped.includes(meal) ? skipped.filter((m) => m !== meal) : [...skipped, meal]);
