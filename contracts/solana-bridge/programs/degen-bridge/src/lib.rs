//! Solana side of the Degen federated TESTNET bridge (P14).
//!
//! Deposits lock SOL or SPL tokens in vault PDAs, write a `DepositReceipt` PDA and emit `Deposited`; attesters read the
//! receipts at the finalized commitment and vote on the Degen chain. Withdrawals burn on the Degen chain; `release`
//! pays out once a transaction carries an Ed25519 program instruction with signatures of `threshold` distinct
//! attesters over the release message (01 §12), and a `Released` PDA makes each outbound id pay once.
//!
//! Testnet only: the security of the bridge is the honesty of `threshold` attesters. Do not send mainnet assets.

use anchor_lang::prelude::*;
use anchor_lang::solana_program::sysvar::instructions::{
    self as ix_sysvar, load_current_index_checked, load_instruction_at_checked,
};
use anchor_lang::system_program;
use anchor_spl::token::{self, Mint, Token, TokenAccount, TransferChecked};

pub mod bech32;
pub mod error;
pub mod sigverify;
pub mod state;

use error::BridgeError;
use state::*;

declare_id!("HvMTjswZ5rN3hn6wNrQpTE3hhf75FoSxWMLfdWzvmkch");

#[program]
pub mod degen_bridge {
    use super::*;

    /// Creates the config. The signer becomes the admin.
    pub fn initialize(
        ctx: Context<Initialize>,
        domain: String,
        recipient_prefix: String,
        guardian: Pubkey,
        attesters: Vec<Pubkey>,
        threshold: u8,
    ) -> Result<()> {
        require!(!domain.is_empty() && domain.len() <= MAX_DOMAIN, BridgeError::InvalidDomain);
        require!(bech32::valid_prefix(&recipient_prefix), BridgeError::InvalidPrefix);
        require_keys_neq!(guardian, Pubkey::default(), BridgeError::NotGuardian);
        check_attesters(&attesters, threshold)?;
        let c = &mut ctx.accounts.config;
        c.admin = ctx.accounts.admin.key();
        c.pending_admin = None;
        c.guardian = guardian;
        c.paused = false;
        c.threshold = threshold;
        c.deposit_nonce = 0;
        c.bump = ctx.bumps.config;
        c.domain = domain;
        c.recipient_prefix = recipient_prefix;
        c.attesters = attesters.clone();
        emit!(AttestersUpdated { attesters, threshold });
        Ok(())
    }

    /// Registers an SPL token (classic token program) and creates its vault.
    pub fn register_token_asset(
        ctx: Context<RegisterTokenAsset>,
        enabled: bool,
        min_amount: u64,
        max_per_tx: u64,
        daily_limit: u64,
    ) -> Result<()> {
        let mint = ctx.accounts.mint.key();
        let decimals = ctx.accounts.mint.decimals;
        init_asset(
            &mut ctx.accounts.asset,
            mint,
            decimals,
            ctx.bumps.asset,
            ctx.bumps.vault,
            enabled,
            min_amount,
            max_per_tx,
            daily_limit,
        )
    }

    /// Registers native SOL and funds its vault PDA with the rent-exempt minimum.
    pub fn register_native_asset(
        ctx: Context<RegisterNativeAsset>,
        enabled: bool,
        min_amount: u64,
        max_per_tx: u64,
        daily_limit: u64,
    ) -> Result<()> {
        let rent = Rent::get()?.minimum_balance(0);
        let have = ctx.accounts.vault.lamports();
        if have < rent {
            system_program::transfer(
                CpiContext::new(
                    ctx.accounts.system_program.to_account_info(),
                    system_program::Transfer {
                        from: ctx.accounts.admin.to_account_info(),
                        to: ctx.accounts.vault.to_account_info(),
                    },
                ),
                rent - have,
            )?;
        }
        init_asset(
            &mut ctx.accounts.asset,
            NATIVE_MINT,
            9,
            ctx.bumps.asset,
            ctx.bumps.vault,
            enabled,
            min_amount,
            max_per_tx,
            daily_limit,
        )
    }

    pub fn update_asset(
        ctx: Context<UpdateAsset>,
        enabled: bool,
        min_amount: u64,
        max_per_tx: u64,
        daily_limit: u64,
    ) -> Result<()> {
        check_limits(min_amount, max_per_tx, daily_limit)?;
        let a = &mut ctx.accounts.asset;
        a.enabled = enabled;
        a.min_amount = min_amount;
        a.max_per_tx = max_per_tx;
        a.daily_limit = daily_limit;
        emit!(AssetUpdated { mint: a.mint, enabled, min_amount, max_per_tx, daily_limit });
        Ok(())
    }

    /// Replaces the attester set (rotation). Same rules as x/bridge: 1..16 unique keys, 2 * threshold > n.
    pub fn set_attesters(ctx: Context<AdminOnly>, attesters: Vec<Pubkey>, threshold: u8) -> Result<()> {
        check_attesters(&attesters, threshold)?;
        let c = &mut ctx.accounts.config;
        c.attesters = attesters.clone();
        c.threshold = threshold;
        emit!(AttestersUpdated { attesters, threshold });
        Ok(())
    }

    pub fn set_guardian(ctx: Context<AdminOnly>, guardian: Pubkey) -> Result<()> {
        require_keys_neq!(guardian, Pubkey::default(), BridgeError::NotGuardian);
        ctx.accounts.config.guardian = guardian;
        Ok(())
    }

    /// First step of an admin transfer; the new admin calls `accept_admin`.
    pub fn propose_admin(ctx: Context<AdminOnly>, new_admin: Pubkey) -> Result<()> {
        ctx.accounts.config.pending_admin = Some(new_admin);
        Ok(())
    }

    pub fn accept_admin(ctx: Context<AcceptAdmin>) -> Result<()> {
        let c = &mut ctx.accounts.config;
        require!(c.pending_admin == Some(ctx.accounts.signer.key()), BridgeError::NotPendingAdmin);
        c.admin = ctx.accounts.signer.key();
        c.pending_admin = None;
        Ok(())
    }

    /// Stops deposits and releases. The guardian (attester auto-pause) or the admin may pause.
    pub fn pause(ctx: Context<Pause>, reason: String) -> Result<()> {
        let c = &mut ctx.accounts.config;
        let by = ctx.accounts.signer.key();
        require!(by == c.guardian || by == c.admin, BridgeError::NotGuardian);
        require!(reason.len() <= MAX_REASON, BridgeError::ReasonTooLong);
        require!(!c.paused, BridgeError::Paused);
        c.paused = true;
        emit!(PausedEvent { by, reason });
        Ok(())
    }

    /// Only the guardian unpauses, after the incident is understood (runbook).
    pub fn unpause(ctx: Context<Pause>) -> Result<()> {
        let c = &mut ctx.accounts.config;
        let by = ctx.accounts.signer.key();
        require_keys_eq!(by, c.guardian, BridgeError::NotGuardian);
        require!(c.paused, BridgeError::NotPaused);
        c.paused = false;
        emit!(UnpausedEvent { by });
        Ok(())
    }

    /// Locks `amount` of an SPL token for `recipient` (a Degen account address).
    pub fn deposit(ctx: Context<DepositToken>, amount: u64, recipient: String) -> Result<()> {
        let mint = ctx.accounts.mint.key();
        check_deposit(&ctx.accounts.config, &ctx.accounts.asset, amount, &recipient)?;
        token::transfer_checked(
            CpiContext::new(
                ctx.accounts.token_program.to_account_info(),
                TransferChecked {
                    from: ctx.accounts.from.to_account_info(),
                    mint: ctx.accounts.mint.to_account_info(),
                    to: ctx.accounts.vault.to_account_info(),
                    authority: ctx.accounts.depositor.to_account_info(),
                },
            ),
            amount,
            ctx.accounts.mint.decimals,
        )?;
        record_deposit(
            &mut ctx.accounts.config,
            &mut ctx.accounts.receipt,
            ctx.bumps.receipt,
            mint,
            ctx.accounts.depositor.key(),
            amount,
            recipient,
        )
    }

    /// Locks `amount` lamports for `recipient` (a Degen account address).
    pub fn deposit_native(ctx: Context<DepositNative>, amount: u64, recipient: String) -> Result<()> {
        check_deposit(&ctx.accounts.config, &ctx.accounts.asset, amount, &recipient)?;
        system_program::transfer(
            CpiContext::new(
                ctx.accounts.system_program.to_account_info(),
                system_program::Transfer {
                    from: ctx.accounts.depositor.to_account_info(),
                    to: ctx.accounts.vault.to_account_info(),
                },
            ),
            amount,
        )?;
        record_deposit(
            &mut ctx.accounts.config,
            &mut ctx.accounts.receipt,
            ctx.bumps.receipt,
            NATIVE_MINT,
            ctx.accounts.depositor.key(),
            amount,
            recipient,
        )
    }

    /// Pays an SPL withdrawal signed by `threshold` attesters. Anyone may relay it and pays the `Released` rent.
    pub fn release(ctx: Context<ReleaseToken>, outbound_id: u64, amount: u64) -> Result<()> {
        let mint = ctx.accounts.mint.key();
        let recipient = ctx.accounts.recipient.key();
        prepare_release(
            &ctx.accounts.config,
            &mut ctx.accounts.asset,
            &ctx.accounts.instructions,
            outbound_id,
            mint,
            recipient,
            amount,
        )?;
        let seeds: &[&[u8]] = &[CONFIG_SEED, &[ctx.accounts.config.bump]];
        token::transfer_checked(
            CpiContext::new_with_signer(
                ctx.accounts.token_program.to_account_info(),
                TransferChecked {
                    from: ctx.accounts.vault.to_account_info(),
                    mint: ctx.accounts.mint.to_account_info(),
                    to: ctx.accounts.recipient_token.to_account_info(),
                    authority: ctx.accounts.config.to_account_info(),
                },
                &[seeds],
            ),
            amount,
            ctx.accounts.mint.decimals,
        )?;
        finish_release(&mut ctx.accounts.released, outbound_id, mint, recipient, amount)
    }

    /// Pays a SOL withdrawal signed by `threshold` attesters.
    pub fn release_native(ctx: Context<ReleaseNative>, outbound_id: u64, amount: u64) -> Result<()> {
        let recipient = ctx.accounts.recipient.key();
        prepare_release(
            &ctx.accounts.config,
            &mut ctx.accounts.asset,
            &ctx.accounts.instructions,
            outbound_id,
            NATIVE_MINT,
            recipient,
            amount,
        )?;
        let bump = [ctx.accounts.asset.vault_bump];
        let seeds: &[&[u8]] = &[VAULT_SEED, NATIVE_MINT.as_ref(), &bump];
        system_program::transfer(
            CpiContext::new_with_signer(
                ctx.accounts.system_program.to_account_info(),
                system_program::Transfer {
                    from: ctx.accounts.vault.to_account_info(),
                    to: ctx.accounts.recipient.to_account_info(),
                },
                &[seeds],
            ),
            amount,
        )?;
        finish_release(&mut ctx.accounts.released, outbound_id, NATIVE_MINT, recipient, amount)
    }
}

// ---------------------------------------------------------------------------------------------- helpers

fn check_attesters(attesters: &[Pubkey], threshold: u8) -> Result<()> {
    let n = attesters.len();
    let t = threshold as usize;
    require!(n > 0 && n <= MAX_ATTESTERS && t > 0 && t <= n && 2 * t > n, BridgeError::InvalidAttesterSet);
    for (i, a) in attesters.iter().enumerate() {
        require!(*a != Pubkey::default() && !attesters[..i].contains(a), BridgeError::InvalidAttesterSet);
    }
    Ok(())
}

fn check_limits(min_amount: u64, max_per_tx: u64, daily_limit: u64) -> Result<()> {
    require!(
        min_amount > 0 && min_amount <= max_per_tx && max_per_tx <= daily_limit,
        BridgeError::InvalidLimits
    );
    Ok(())
}

#[allow(clippy::too_many_arguments)]
fn init_asset(
    a: &mut Account<Asset>,
    mint: Pubkey,
    decimals: u8,
    bump: u8,
    vault_bump: u8,
    enabled: bool,
    min_amount: u64,
    max_per_tx: u64,
    daily_limit: u64,
) -> Result<()> {
    check_limits(min_amount, max_per_tx, daily_limit)?;
    a.mint = mint;
    a.decimals = decimals;
    a.enabled = enabled;
    a.min_amount = min_amount;
    a.max_per_tx = max_per_tx;
    a.daily_limit = daily_limit;
    a.window_start = 0;
    a.window_used = 0;
    a.bump = bump;
    a.vault_bump = vault_bump;
    emit!(AssetUpdated { mint, enabled, min_amount, max_per_tx, daily_limit });
    Ok(())
}

fn check_deposit(config: &Config, asset: &Asset, amount: u64, recipient: &str) -> Result<()> {
    require!(!config.paused, BridgeError::Paused);
    require!(asset.enabled, BridgeError::AssetDisabled);
    require!(amount >= asset.min_amount && amount <= asset.max_per_tx, BridgeError::AmountOutOfRange);
    require!(bech32::is_account_address(recipient, &config.recipient_prefix), BridgeError::InvalidRecipient);
    Ok(())
}

fn record_deposit(
    config: &mut Account<Config>,
    receipt: &mut Account<DepositReceipt>,
    bump: u8,
    mint: Pubkey,
    depositor: Pubkey,
    amount: u64,
    recipient: String,
) -> Result<()> {
    let nonce = config.deposit_nonce.checked_add(1).ok_or(BridgeError::Overflow)?;
    config.deposit_nonce = nonce;
    receipt.nonce = nonce;
    receipt.mint = mint;
    receipt.depositor = depositor;
    receipt.amount = amount;
    receipt.slot = Clock::get()?.slot;
    receipt.bump = bump;
    receipt.recipient = recipient.clone();
    emit!(Deposited { nonce, mint, depositor, recipient, amount });
    Ok(())
}

fn prepare_release(
    config: &Config,
    asset: &mut Account<Asset>,
    instructions: &AccountInfo,
    outbound_id: u64,
    mint: Pubkey,
    recipient: Pubkey,
    amount: u64,
) -> Result<()> {
    require!(!config.paused, BridgeError::Paused);
    require!(amount > 0, BridgeError::InvalidAmount);

    let message = sigverify::release_message(&config.domain, &crate::ID, outbound_id, &mint, &recipient, amount);
    let current = load_current_index_checked(instructions)? as usize;
    require!(current > 0, BridgeError::MissingSignatures);
    let ix = load_instruction_at_checked(current - 1, instructions)?;
    let signed = sigverify::count_attester_signatures(&ix, &message, &config.attesters)?;
    require!(signed >= config.threshold as usize, BridgeError::NotEnoughSignatures);

    // A disabled asset still releases (already burned on the Degen chain); `pause` stops both sides.
    let now = Clock::get()?.unix_timestamp;
    if now >= asset.window_start.saturating_add(WINDOW_SECS) {
        asset.window_start = now;
        asset.window_used = 0;
    }
    let used = asset.window_used.checked_add(amount).ok_or(BridgeError::Overflow)?;
    require!(used <= asset.daily_limit, BridgeError::DailyLimitExceeded);
    asset.window_used = used;
    Ok(())
}

fn finish_release(
    released: &mut Account<Released>,
    outbound_id: u64,
    mint: Pubkey,
    recipient: Pubkey,
    amount: u64,
) -> Result<()> {
    released.outbound_id = outbound_id;
    released.mint = mint;
    released.recipient = recipient;
    released.amount = amount;
    released.slot = Clock::get()?.slot;
    emit!(ReleasedEvent { outbound_id, mint, recipient, amount });
    Ok(())
}

// ---------------------------------------------------------------------------------------------- accounts

#[derive(Accounts)]
pub struct Initialize<'info> {
    #[account(init, payer = admin, space = 8 + Config::INIT_SPACE, seeds = [CONFIG_SEED], bump)]
    pub config: Account<'info, Config>,
    #[account(mut)]
    pub admin: Signer<'info>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct RegisterTokenAsset<'info> {
    #[account(seeds = [CONFIG_SEED], bump = config.bump, has_one = admin @ BridgeError::NotAdmin)]
    pub config: Account<'info, Config>,
    #[account(mut)]
    pub admin: Signer<'info>,
    pub mint: Account<'info, Mint>,
    #[account(init, payer = admin, space = 8 + Asset::INIT_SPACE, seeds = [ASSET_SEED, mint.key().as_ref()], bump)]
    pub asset: Account<'info, Asset>,
    #[account(
        init,
        payer = admin,
        seeds = [VAULT_SEED, mint.key().as_ref()],
        bump,
        token::mint = mint,
        token::authority = config,
    )]
    pub vault: Account<'info, TokenAccount>,
    pub token_program: Program<'info, Token>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct RegisterNativeAsset<'info> {
    #[account(seeds = [CONFIG_SEED], bump = config.bump, has_one = admin @ BridgeError::NotAdmin)]
    pub config: Account<'info, Config>,
    #[account(mut)]
    pub admin: Signer<'info>,
    #[account(init, payer = admin, space = 8 + Asset::INIT_SPACE, seeds = [ASSET_SEED, NATIVE_MINT.as_ref()], bump)]
    pub asset: Account<'info, Asset>,
    #[account(mut, seeds = [VAULT_SEED, NATIVE_MINT.as_ref()], bump)]
    pub vault: SystemAccount<'info>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct UpdateAsset<'info> {
    #[account(seeds = [CONFIG_SEED], bump = config.bump, has_one = admin @ BridgeError::NotAdmin)]
    pub config: Account<'info, Config>,
    pub admin: Signer<'info>,
    #[account(mut, seeds = [ASSET_SEED, asset.mint.as_ref()], bump = asset.bump)]
    pub asset: Account<'info, Asset>,
}

#[derive(Accounts)]
pub struct AdminOnly<'info> {
    #[account(mut, seeds = [CONFIG_SEED], bump = config.bump, has_one = admin @ BridgeError::NotAdmin)]
    pub config: Account<'info, Config>,
    pub admin: Signer<'info>,
}

#[derive(Accounts)]
pub struct AcceptAdmin<'info> {
    #[account(mut, seeds = [CONFIG_SEED], bump = config.bump)]
    pub config: Account<'info, Config>,
    pub signer: Signer<'info>,
}

#[derive(Accounts)]
pub struct Pause<'info> {
    #[account(mut, seeds = [CONFIG_SEED], bump = config.bump)]
    pub config: Account<'info, Config>,
    pub signer: Signer<'info>,
}

#[derive(Accounts)]
pub struct DepositToken<'info> {
    #[account(mut, seeds = [CONFIG_SEED], bump = config.bump)]
    pub config: Account<'info, Config>,
    #[account(seeds = [ASSET_SEED, mint.key().as_ref()], bump = asset.bump)]
    pub asset: Account<'info, Asset>,
    pub mint: Account<'info, Mint>,
    #[account(mut, seeds = [VAULT_SEED, mint.key().as_ref()], bump = asset.vault_bump)]
    pub vault: Account<'info, TokenAccount>,
    #[account(mut, token::mint = mint, token::authority = depositor)]
    pub from: Account<'info, TokenAccount>,
    #[account(mut)]
    pub depositor: Signer<'info>,
    #[account(
        init,
        payer = depositor,
        space = 8 + DepositReceipt::INIT_SPACE,
        seeds = [DEPOSIT_SEED, (config.deposit_nonce + 1).to_le_bytes().as_ref()],
        bump,
    )]
    pub receipt: Account<'info, DepositReceipt>,
    pub token_program: Program<'info, Token>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct DepositNative<'info> {
    #[account(mut, seeds = [CONFIG_SEED], bump = config.bump)]
    pub config: Account<'info, Config>,
    #[account(seeds = [ASSET_SEED, NATIVE_MINT.as_ref()], bump = asset.bump)]
    pub asset: Account<'info, Asset>,
    #[account(mut, seeds = [VAULT_SEED, NATIVE_MINT.as_ref()], bump = asset.vault_bump)]
    pub vault: SystemAccount<'info>,
    #[account(mut)]
    pub depositor: Signer<'info>,
    #[account(
        init,
        payer = depositor,
        space = 8 + DepositReceipt::INIT_SPACE,
        seeds = [DEPOSIT_SEED, (config.deposit_nonce + 1).to_le_bytes().as_ref()],
        bump,
    )]
    pub receipt: Account<'info, DepositReceipt>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
#[instruction(outbound_id: u64)]
pub struct ReleaseToken<'info> {
    #[account(seeds = [CONFIG_SEED], bump = config.bump)]
    pub config: Account<'info, Config>,
    #[account(mut, seeds = [ASSET_SEED, mint.key().as_ref()], bump = asset.bump)]
    pub asset: Account<'info, Asset>,
    pub mint: Account<'info, Mint>,
    #[account(mut, seeds = [VAULT_SEED, mint.key().as_ref()], bump = asset.vault_bump)]
    pub vault: Account<'info, TokenAccount>,
    /// CHECK: the wallet named in the signed message; only its key is read.
    pub recipient: UncheckedAccount<'info>,
    #[account(mut, token::mint = mint, token::authority = recipient)]
    pub recipient_token: Account<'info, TokenAccount>,
    #[account(
        init,
        payer = payer,
        space = 8 + Released::INIT_SPACE,
        seeds = [RELEASED_SEED, outbound_id.to_le_bytes().as_ref()],
        bump,
    )]
    pub released: Account<'info, Released>,
    #[account(mut)]
    pub payer: Signer<'info>,
    /// CHECK: the instructions sysvar, pinned by address.
    #[account(address = ix_sysvar::ID)]
    pub instructions: UncheckedAccount<'info>,
    pub token_program: Program<'info, Token>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
#[instruction(outbound_id: u64)]
pub struct ReleaseNative<'info> {
    #[account(seeds = [CONFIG_SEED], bump = config.bump)]
    pub config: Account<'info, Config>,
    #[account(mut, seeds = [ASSET_SEED, NATIVE_MINT.as_ref()], bump = asset.bump)]
    pub asset: Account<'info, Asset>,
    #[account(mut, seeds = [VAULT_SEED, NATIVE_MINT.as_ref()], bump = asset.vault_bump)]
    pub vault: SystemAccount<'info>,
    #[account(mut)]
    pub recipient: SystemAccount<'info>,
    #[account(
        init,
        payer = payer,
        space = 8 + Released::INIT_SPACE,
        seeds = [RELEASED_SEED, outbound_id.to_le_bytes().as_ref()],
        bump,
    )]
    pub released: Account<'info, Released>,
    #[account(mut)]
    pub payer: Signer<'info>,
    /// CHECK: the instructions sysvar, pinned by address.
    #[account(address = ix_sysvar::ID)]
    pub instructions: UncheckedAccount<'info>,
    pub system_program: Program<'info, System>,
}
