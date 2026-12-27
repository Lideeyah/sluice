import { Asset, BASE_FEE, Horizon, Memo, Networks, Operation, TransactionBuilder } from "@stellar/stellar-sdk";

const horizon = new Horizon.Server("https://horizon-testnet.stellar.org");

/** The usual payout path: every withdrawal becomes a payment operation. */
export async function payOut({ signer, destination, asset, amount, memo }) {
  const [code, issuer] = asset.split(":");
  const account = await horizon.loadAccount(signer.publicKey());
  const builder = new TransactionBuilder(account, { fee: BASE_FEE, networkPassphrase: Networks.TESTNET })
    .addOperation(
      Operation.payment({
        destination, // Throws "destination is invalid" for C and W addresses.
        asset: issuer ? new Asset(code, issuer) : Asset.native(),
        amount,
      }),
    )
    .setTimeout(60);
  if (memo) builder.addMemo(Memo.text(memo));

  const transaction = builder.build();
  transaction.sign(signer);
  const { hash } = await horizon.submitTransaction(transaction);
  return { sent: true, hash };
}
