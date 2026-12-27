// `pnpm matrix`: sends one real withdrawal to every address class, plus the two
// ids most likely to be mishandled, from this installation's own account. Stop
// a running `pnpm start` first, since both use the same database.
import { encodeMuxedContract, MAX_ID } from "@sluice/core";
import { startService } from "./lib.ts";

const service = await startService({ own: true });
try {
  const overview = await service.client.ready();
  const [dollars, lumens] = overview.assets.map((asset: { ref: string }) => asset.ref);
  const { samples } = overview;
  const payments = [
    { destination: samples.classic, asset: dollars, amount: "120.5" },
    { destination: samples.muxed, asset: dollars, amount: "75.25" },
    { destination: samples.contract, asset: dollars, amount: "40" },
    { destination: encodeMuxedContract(samples.vault, 4242n), asset: dollars, amount: "250" },
    { destination: encodeMuxedContract(samples.vault, 0n), asset: dollars, amount: "10" },
    { destination: encodeMuxedContract(samples.vault, MAX_ID), asset: lumens, amount: "5.0000001" },
  ];
  for (const payment of payments) {
    const settled = await service.client.pay(payment);
    console.log(settled.destination.class.padEnd(15), settled.receipt.hash, settled.receipt.toMuxedId ?? "");
  }
} finally {
  await service.stop();
}
