use anchor_lang::prelude::*;

pub const CONFIG_SEED: &[u8] = b"config";
pub const ASSET_SEED: &[u8] = b"asset";
pub const VAULT_SEED: &[u8] = b"vault";
pub const DEPOSIT_SEED: &[u8] = b"deposit";
pub const RELEASED_SEED: &[u8] = b"released";

/// Same cap as `MaxAttesters` in x/bridge and the EVM contract.
pub const MAX_ATTESTERS: usize = 16;
pub const MAX_DOMAIN: usize = 64;
pub const MAX_PREFIX: usize = 32;
/// Degen account: prefix + "1" + 32 data chars + 6 checksum chars.
pub const MAX_RECIPIENT: usize = MAX_PREFIX + 39;
pub const MAX_REASON: usize = 256;
/// Release window; the chain enforces its rolling 24 h limit first, this bucket is a second line.
pub const WINDOW_SECS: i64 = 86_400;

/// Native SOL is bridged under the all-zero key (`11111111111111111111111111111111`).
pub const NATIVE_MINT: Pubkey = Pubkey::new_from_array([0u8; 32]);

#[account]
#[derive(InitSpace)]
pub struct Config {
    pub admin: Pubkey,
    pub pending_admin: Option<Pubkey>,
    pub guardian: Pubkey,
    pub paused: bool,
    pub threshold: u8,
    /// Last deposit nonce; the first deposit gets 1.
    pub deposit_nonce: u64,
    pub bump: u8,
    /// Release payload domain, `<CODENAME>_BRIDGE_V1`.
    #[max_len(64)]
    pub domain: String,
    /// Bech32 prefix of Degen account addresses.
    #[max_len(32)]
    pub recipient_prefix: String,
    #[max_len(16)]
    pub attesters: Vec<Pubkey>,
}

#[account]
#[derive(InitSpace)]
pub struct Asset {
    /// SPL mint, or `NATIVE_MINT` for SOL.
    pub mint: Pubkey,
    pub decimals: u8,
    pub enabled: bool,
    pub min_amount: u64,
    pub max_per_tx: u64,
    pub daily_limit: u64,
    pub window_start: i64,
    pub window_used: u64,
    pub bump: u8,
    pub vault_bump: u8,
}

/// One per deposit, never closed: attesters read it as the authoritative record of the deposit.
#[account]
#[derive(InitSpace)]
pub struct DepositReceipt {
    pub nonce: u64,
    pub mint: Pubkey,
    pub depositor: Pubkey,
    pub amount: u64,
    pub slot: u64,
    pub bump: u8,
    #[max_len(71)]
    pub recipient: String,
}

/// Marks an outbound id as paid; its existence is the replay guard.
#[account]
#[derive(InitSpace)]
pub struct Released {
    pub outbound_id: u64,
    pub mint: Pubkey,
    pub recipient: Pubkey,
    pub amount: u64,
    pub slot: u64,
}

#[event]
pub struct Deposited {
    pub nonce: u64,
    pub mint: Pubkey,
    pub depositor: Pubkey,
    pub recipient: String,
    pub amount: u64,
}

#[event]
pub struct ReleasedEvent {
    pub outbound_id: u64,
    pub mint: Pubkey,
    pub recipient: Pubkey,
    pub amount: u64,
}

#[event]
pub struct PausedEvent {
    pub by: Pubkey,
    pub reason: String,
}

#[event]
pub struct UnpausedEvent {
    pub by: Pubkey,
}

#[event]
pub struct AttestersUpdated {
    pub attesters: Vec<Pubkey>,
    pub threshold: u8,
}

#[event]
pub struct AssetUpdated {
    pub mint: Pubkey,
    pub enabled: bool,
    pub min_amount: u64,
    pub max_per_tx: u64,
    pub daily_limit: u64,
}
