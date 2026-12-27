#![no_std]
//! A vault that many customers pay into through one contract address.
//!
//! Each customer is a 64-bit id, and pays to the vault's `W…` address carrying
//! that id. The asset contract does not call a recipient, and a contract cannot
//! read events, so the vault cannot learn the id by itself. Its owner reads each
//! transfer event off the ledger and reports it with `credit`.
//!
//! The owner is trusted to report the right id. It is not trusted with the
//! totals: the vault refuses to credit more than it has actually received, and
//! refuses to credit the same transaction twice.

use soroban_sdk::{
    contract, contracterror, contractevent, contractimpl, contracttype, panic_with_error, token,
    Address, BytesN, Env,
};

const DAY: u32 = 17_280;
const KEEP_FOR: u32 = 90 * DAY;
const RENEW_BELOW: u32 = 60 * DAY;

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq)]
#[repr(u32)]
pub enum VaultError {
    AmountNotPositive = 1,
    AlreadyCredited = 2,
    ExceedsReceived = 3,
}

#[contracttype]
#[derive(Clone)]
enum Key {
    Owner,
    /// Everything credited so far, per token.
    Credited(Address),
    /// Everything swept out so far, per token.
    Swept(Address),
    /// What one customer has paid in, per token.
    Balance(Address, u64),
    /// A transaction that has been credited.
    Deposit(BytesN<32>),
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Credited {
    #[topic]
    pub token: Address,
    #[topic]
    pub id: u64,
    pub amount: i128,
    pub transaction: BytesN<32>,
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Swept {
    #[topic]
    pub token: Address,
    #[topic]
    pub to: Address,
    pub amount: i128,
}

#[contract]
pub struct Vault;

#[contractimpl]
impl Vault {
    pub fn __constructor(env: Env, owner: Address) {
        env.storage().instance().set(&Key::Owner, &owner);
    }

    /// Credits a deposit to the customer named in its transfer event.
    ///
    /// `transaction` is the hash of the transaction that carried the transfer.
    /// Returns the customer's new balance.
    pub fn credit(
        env: Env,
        token: Address,
        id: u64,
        amount: i128,
        transaction: BytesN<32>,
    ) -> i128 {
        Self::require_owner(&env);
        if amount <= 0 {
            panic_with_error!(&env, VaultError::AmountNotPositive);
        }

        let deposit = Key::Deposit(transaction.clone());
        if env.storage().persistent().has(&deposit) {
            panic_with_error!(&env, VaultError::AlreadyCredited);
        }

        let credited = read(&env, &Key::Credited(token.clone())) + amount;
        if credited > Self::received(env.clone(), token.clone()) {
            panic_with_error!(&env, VaultError::ExceedsReceived);
        }

        let account = Key::Balance(token.clone(), id);
        let balance = read(&env, &account) + amount;

        write(&env, &Key::Credited(token.clone()), credited);
        write(&env, &account, balance);
        env.storage().persistent().set(&deposit, &());
        env.storage()
            .persistent()
            .extend_ttl(&deposit, RENEW_BELOW, KEEP_FOR);

        Credited {
            token,
            id,
            amount,
            transaction,
        }
        .publish(&env);
        balance
    }

    /// What one customer has paid in. Zero for an id never seen.
    pub fn balance_of(env: Env, token: Address, id: u64) -> i128 {
        read(&env, &Key::Balance(token, id))
    }

    /// The sum of every customer's balance.
    pub fn credited(env: Env, token: Address) -> i128 {
        read(&env, &Key::Credited(token))
    }

    /// Everything that has ever reached the vault, including what was swept out.
    pub fn received(env: Env, token: Address) -> i128 {
        token::TokenClient::new(&env, &token).balance(&env.current_contract_address())
            + read(&env, &Key::Swept(token))
    }

    /// Whether a transaction has been credited.
    pub fn is_credited(env: Env, transaction: BytesN<32>) -> bool {
        env.storage().persistent().has(&Key::Deposit(transaction))
    }

    /// Moves funds out. Customers keep their balances: a sweep changes where the
    /// money is held, not who it belongs to.
    pub fn sweep(env: Env, token: Address, to: Address, amount: i128) {
        Self::require_owner(&env);
        if amount <= 0 {
            panic_with_error!(&env, VaultError::AmountNotPositive);
        }
        let key = Key::Swept(token.clone());
        write(&env, &key, read(&env, &key) + amount);
        token::TokenClient::new(&env, &token).transfer(
            &env.current_contract_address(),
            &to,
            &amount,
        );
        Swept { token, to, amount }.publish(&env);
    }

    pub fn owner(env: Env) -> Address {
        env.storage().instance().get(&Key::Owner).unwrap()
    }

    fn require_owner(env: &Env) {
        Self::owner(env.clone()).require_auth();
        env.storage().instance().extend_ttl(RENEW_BELOW, KEEP_FOR);
    }
}

fn read(env: &Env, key: &Key) -> i128 {
    env.storage().persistent().get(key).unwrap_or(0)
}

fn write(env: &Env, key: &Key, value: i128) {
    env.storage().persistent().set(key, &value);
    env.storage()
        .persistent()
        .extend_ttl(key, RENEW_BELOW, KEEP_FOR);
}

#[cfg(test)]
mod test;
