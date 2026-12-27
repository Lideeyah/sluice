import { fail } from "./problems.js";

const MAX_I64 = 2n ** 63n - 1n;
const MAX_I128 = 2n ** 127n - 1n;

/** Turns "12.5" into base units. Throws rather than rounding. */
export function parseAmount(text: string, decimals: number): bigint {
  const match = /^(\d+)(?:\.(\d+))?$/.exec(text.trim());
  const whole = match?.[1];
  const fraction = match?.[2] ?? "";
  if (whole === undefined) return fail("AMOUNT_INVALID");
  if (fraction.length > decimals) {
    return fail("AMOUNT_INVALID", {
      message: `This asset can be sent in steps no smaller than ${decimals} decimal places.`,
      action: "Shorten the amount and try again.",
    });
  }
  const units = BigInt(whole + fraction.padEnd(decimals, "0"));
  if (units === 0n) return fail("AMOUNT_INVALID");
  // Classic assets are 64-bit on the ledger; contract tokens are 128-bit.
  if (units > (decimals === 7 ? MAX_I64 : MAX_I128)) return fail("AMOUNT_INVALID");
  return units;
}

/** Base units to a plain decimal string, without trailing zeros. */
export function formatAmount(units: bigint, decimals: number): string {
  const sign = units < 0n ? "-" : "";
  const digits = (units < 0n ? -units : units).toString().padStart(decimals + 1, "0");
  const whole = digits.slice(0, digits.length - decimals);
  const fraction = digits.slice(digits.length - decimals).replace(/0+$/, "");
  return `${sign}${whole}${fraction === "" ? "" : `.${fraction}`}`;
}
