import { createHmac } from "node:crypto";
import { Keypair } from "@stellar/stellar-sdk";

/**
 * The keys this installation signs with.
 *
 * Only the operator key is configured. The others play the outside parties in
 * the demo (the asset's issuer, the vault's owner, a customer) and are derived
 * from it, so nothing else needs storing and a wiped database loses nothing.
 */
export interface Keys {
  operator: Keypair;
  issuer: Keypair;
  vaultOwner: Keypair;
  customer: Keypair;
}

export function deriveKeys(operatorSecret: string): Keys {
  const operator = Keypair.fromSecret(operatorSecret);
  const derive = (role: string) =>
    Keypair.fromRawEd25519Seed(createHmac("sha256", operator.rawSecretKey()).update(`sluice/${role}`).digest());
  return { operator, issuer: derive("issuer"), vaultOwner: derive("vault-owner"), customer: derive("customer") };
}
