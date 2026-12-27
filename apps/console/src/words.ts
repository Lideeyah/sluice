import type { DestinationClass, Route } from "@sluice/core/routing";
import type { State } from "./api.js";

/** The words the console uses for things, kept together so they stay the same everywhere. */

export const CLASS_BADGE: Record<DestinationClass, string> = {
  classic: "Classic",
  muxed: "Muxed",
  contract: "Contract",
  "muxed-contract": "Muxed contract",
};

/** Used in the send button and again in the confirmation, word for word. */
export const CLASS_NAME: Record<DestinationClass, string> = {
  classic: "a standard account",
  muxed: "an account with a customer number",
  contract: "a contract address",
  "muxed-contract": "a contract address with a customer number",
};

export const ROUTE_BADGE: Record<Route, string> = {
  "classic-payment": "Classic payment",
  "contract-transfer": "Contract transfer",
  blocked: "Blocked",
};

export type Tone = "neutral" | "pending" | "settled" | "blocked";

export const STATE: Record<State, { label: string; tone: Tone }> = {
  draft: { label: "Draft", tone: "neutral" },
  planned: { label: "Not checked yet", tone: "neutral" },
  simulated: { label: "Dry run done", tone: "neutral" },
  submitting: { label: "Sending", tone: "pending" },
  pending: { label: "Waiting for the network", tone: "pending" },
  settled: { label: "Confirmed", tone: "settled" },
  blocked: { label: "Blocked", tone: "blocked" },
  failed: { label: "Failed", tone: "blocked" },
};

/** First 8 and last 6: an operator checks the end of an address, so it is never cut off. */
export function middle(value: string): string {
  return value.length <= 17 ? value : `${value.slice(0, 8)}…${value.slice(-6)}`;
}

/** Ids run to twenty digits. The whole number is always in the title and the detail view. */
export function shortId(id: string): string {
  return id.length <= 12 ? id : `${id.slice(0, 5)}…${id.slice(-5)}`;
}

/** Digit grouping for amounts, leaving the decimals exactly as they are. */
export function grouped(amount: string): string {
  const [whole = "", fraction] = amount.split(".");
  const spaced = whole.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  return fraction === undefined ? spaced : `${spaced}.${fraction}`;
}

/** The same number of decimals on every row, so a column of figures lines up. */
export function aligned(amount: string, places = 7): string {
  const [whole = "", fraction = ""] = amount.split(".");
  return `${grouped(whole)}.${fraction.padEnd(places, "0")}`;
}

const TIME = new Intl.DateTimeFormat("en-GB", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit", second: "2-digit" });
export const when = (iso: string): string => TIME.format(new Date(iso));
