#![no_std]
//! A custom token that is not a Stellar asset.
//!
//! Its `transfer` takes a plain `Address`, as most custom tokens do, so it cannot
//! be sent to an address carrying a customer id. It is deployed next to the
//! vault so that the refusal, and the fallback offered in its place, can be
//! exercised against a real contract.

use soroban_sdk::{
    contract, contracterror, contractevent, contractimpl, contracttype, panic_with_error, Address,
    Env, String,
};

const DAY: u32 = 17_280;
const KEEP_FOR: u32 = 90 * DAY;
const RENEW_BELOW: u32 = 60 * DAY;

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq)]
#[repr(u32)]
pub enum TokenError {
    AmountNotPositive = 1,
    InsufficientBalance = 2,
}

#[contracttype]
#[derive(Clone)]
enum Key {
    Admin,
    Name,
    Symbol,
    Balance(Address),
}

#[contractevent(data_format = "single-value")]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Transfer {
    #[topic]
    pub from: Address,
    #[topic]
    pub to: Address,
    pub amount: i128,
}

#[contractevent(data_format = "single-value")]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Mint {
    #[topic]
    pub to: Address,
    pub amount: i128,
}

#[contract]
pub struct Token;

#[contractimpl]
impl Token {
    pub fn __constructor(env: Env, admin: Address, name: String, symbol: String) {
        let store = env.storage().instance();
        store.set(&Key::Admin, &admin);
        store.set(&Key::Name, &name);
        store.set(&Key::Symbol, &symbol);
    }

    pub fn mint(env: Env, to: Address, amount: i128) {
        let admin: Address = env.storage().instance().get(&Key::Admin).unwrap();
        admin.require_auth();
        check(&env, amount);
        set(&env, &to, Self::balance(env.clone(), to.clone()) + amount);
        Mint { to, amount }.publish(&env);
    }

    pub fn transfer(env: Env, from: Address, to: Address, amount: i128) {
        from.require_auth();
        check(&env, amount);
        let held = Self::balance(env.clone(), from.clone());
        if held < amount {
            panic_with_error!(&env, TokenError::InsufficientBalance);
        }
        set(&env, &from, held - amount);
        set(&env, &to, Self::balance(env.clone(), to.clone()) + amount);
        Transfer { from, to, amount }.publish(&env);
    }

    pub fn balance(env: Env, id: Address) -> i128 {
        env.storage()
            .persistent()
            .get(&Key::Balance(id))
            .unwrap_or(0)
    }

    pub fn decimals(_env: Env) -> u32 {
        2
    }

    pub fn name(env: Env) -> String {
        env.storage().instance().get(&Key::Name).unwrap()
    }

    pub fn symbol(env: Env) -> String {
        env.storage().instance().get(&Key::Symbol).unwrap()
    }
}

fn check(env: &Env, amount: i128) {
    env.storage().instance().extend_ttl(RENEW_BELOW, KEEP_FOR);
    if amount <= 0 {
        panic_with_error!(env, TokenError::AmountNotPositive);
    }
}

fn set(env: &Env, id: &Address, amount: i128) {
    let key = Key::Balance(id.clone());
    env.storage().persistent().set(&key, &amount);
    env.storage()
        .persistent()
        .extend_ttl(&key, RENEW_BELOW, KEEP_FOR);
}

#[cfg(test)]
mod test {
    use super::*;
    use soroban_sdk::testutils::Address as _;

    #[test]
    fn moves_between_holders_and_refuses_overdrafts() {
        let env = Env::default();
        env.mock_all_auths();
        let (admin, a, b) = (
            Address::generate(&env),
            Address::generate(&env),
            Address::generate(&env),
        );
        let args = (
            &admin,
            String::from_str(&env, "Sluice Points"),
            String::from_str(&env, "PTS"),
        );
        let token = TokenClient::new(&env, &env.register(Token, args));
        token.mint(&a, &100);
        token.transfer(&a, &b, &40);
        assert_eq!((token.balance(&a), token.balance(&b)), (60, 40));
        assert_eq!(
            token.try_transfer(&a, &b, &61),
            Err(Ok(TokenError::InsufficientBalance.into()))
        );
        assert_eq!(
            token.try_transfer(&a, &b, &0),
            Err(Ok(TokenError::AmountNotPositive.into()))
        );
    }
}
