extern crate std;

use super::*;
use soroban_sdk::{
    testutils::{Address as _, MockAuth, MockAuthInvoke, MuxedAddress as _},
    token::{StellarAssetClient, TokenClient},
    IntoVal, MuxedAddress,
};

struct Setup {
    env: Env,
    vault: VaultClient<'static>,
    asset: TokenClient<'static>,
    payer: Address,
    owner: Address,
}

fn setup() -> Setup {
    let env = Env::default();
    env.mock_all_auths();
    let owner = Address::generate(&env);
    let payer = Address::generate(&env);
    let vault = VaultClient::new(&env, &env.register(Vault, (&owner,)));
    let contract = env.register_stellar_asset_contract_v2(Address::generate(&env));
    StellarAssetClient::new(&env, &contract.address()).mint(&payer, &1_000);
    let asset = TokenClient::new(&env, &contract.address());
    Setup {
        env,
        vault,
        asset,
        payer,
        owner,
    }
}

impl Setup {
    /// Pays the vault the way a real withdrawal does: a plain asset transfer.
    fn pay(&self, id: u64, amount: i128) {
        let to = MuxedAddress::new(self.vault.address.clone(), id);
        self.asset.transfer(&self.payer, &to, &amount);
    }

    fn hash(&self, n: u8) -> BytesN<32> {
        BytesN::from_array(&self.env, &[n; 32])
    }
}

#[test]
fn credits_only_the_customer_who_paid() {
    let s = setup();
    s.pay(7, 100);
    assert_eq!(s.vault.credit(&s.asset.address, &7, &100, &s.hash(1)), 100);
    assert_eq!(s.vault.balance_of(&s.asset.address, &7), 100);
    for other in [0, 6, 8, u64::MAX] {
        assert_eq!(s.vault.balance_of(&s.asset.address, &other), 0);
    }
}

#[test]
fn ids_at_both_ends_of_the_range_are_distinct_customers() {
    let s = setup();
    for (n, id) in [(1u8, 0u64), (2, u64::MAX)] {
        s.pay(id, 10 * i128::from(n));
        s.vault
            .credit(&s.asset.address, &id, &(10 * i128::from(n)), &s.hash(n));
    }
    assert_eq!(s.vault.balance_of(&s.asset.address, &0), 10);
    assert_eq!(s.vault.balance_of(&s.asset.address, &u64::MAX), 20);
    assert_eq!(s.vault.credited(&s.asset.address), 30);
}

#[test]
fn a_transaction_is_credited_once() {
    let s = setup();
    s.pay(7, 100);
    s.pay(7, 100);
    s.vault.credit(&s.asset.address, &7, &100, &s.hash(1));
    assert!(s.vault.is_credited(&s.hash(1)));
    assert_eq!(
        s.vault.try_credit(&s.asset.address, &7, &100, &s.hash(1)),
        Err(Ok(VaultError::AlreadyCredited.into()))
    );
    assert_eq!(s.vault.balance_of(&s.asset.address, &7), 100);
}

#[test]
fn never_credits_more_than_it_received() {
    let s = setup();
    s.pay(7, 100);
    assert_eq!(
        s.vault.try_credit(&s.asset.address, &7, &101, &s.hash(1)),
        Err(Ok(VaultError::ExceedsReceived.into()))
    );
    s.vault.credit(&s.asset.address, &7, &100, &s.hash(1));
    assert_eq!(
        s.vault.try_credit(&s.asset.address, &8, &1, &s.hash(2)),
        Err(Ok(VaultError::ExceedsReceived.into()))
    );
}

#[test]
fn refuses_amounts_that_are_not_positive() {
    let s = setup();
    s.pay(7, 100);
    for amount in [0, -1] {
        assert_eq!(
            s.vault
                .try_credit(&s.asset.address, &7, &amount, &s.hash(1)),
            Err(Ok(VaultError::AmountNotPositive.into()))
        );
        assert_eq!(
            s.vault.try_sweep(&s.asset.address, &s.owner, &amount),
            Err(Ok(VaultError::AmountNotPositive.into()))
        );
    }
}

#[test]
fn a_sweep_moves_money_and_leaves_balances_alone() {
    let s = setup();
    s.pay(7, 100);
    s.vault.credit(&s.asset.address, &7, &100, &s.hash(1));
    s.vault.sweep(&s.asset.address, &s.owner, &60);
    assert_eq!(s.asset.balance(&s.owner), 60);
    assert_eq!(s.asset.balance(&s.vault.address), 40);
    assert_eq!(s.vault.balance_of(&s.asset.address, &7), 100);
    assert_eq!(s.vault.received(&s.asset.address), 100);

    // Deposits after a sweep are still credited in full, and no further.
    s.pay(8, 50);
    s.vault.credit(&s.asset.address, &8, &50, &s.hash(2));
    assert!(s
        .vault
        .try_credit(&s.asset.address, &8, &1, &s.hash(3))
        .is_err());
}

#[test]
fn only_the_owner_can_credit_or_sweep() {
    let s = setup();
    s.pay(7, 100);
    let stranger = Address::generate(&s.env);

    let credit = (s.asset.address.clone(), 7u64, 100i128, s.hash(1)).into_val(&s.env);
    let sweep = (s.asset.address.clone(), stranger.clone(), 100i128).into_val(&s.env);
    for (name, args) in [("credit", credit), ("sweep", sweep)] {
        s.env.mock_auths(&[MockAuth {
            address: &stranger,
            invoke: &MockAuthInvoke {
                contract: &s.vault.address,
                fn_name: name,
                args,
                sub_invokes: &[],
            },
        }]);
        let refused = match name {
            "credit" => s
                .vault
                .try_credit(&s.asset.address, &7, &100, &s.hash(1))
                .is_err(),
            _ => s
                .vault
                .try_sweep(&s.asset.address, &stranger, &100)
                .is_err(),
        };
        assert!(refused, "{name} accepted a stranger");
    }
    assert_eq!(s.vault.owner(), s.owner);
}
