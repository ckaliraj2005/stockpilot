/** Money is stored and computed as integer minor units (cents). */
export function formatMoney(cents: number): string {
  return (cents / 100).toFixed(2);
}
