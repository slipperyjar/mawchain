use anchor_lang::prelude::*;

#[error_code]
pub enum BridgeError {
    #[msg("The bridge is paused")]
    Paused,
    #[msg("The bridge is not paused")]
    NotPaused,
    #[msg("Only the guardian may do this")]
    NotGuardian,
    #[msg("Only the admin may do this")]
    NotAdmin,
    #[msg("No pending admin transfer to this signer")]
    NotPendingAdmin,
    #[msg("Domain must be 1..64 bytes")]
    InvalidDomain,
    #[msg("Recipient prefix must be 1..32 lowercase letters")]
    InvalidPrefix,
    #[msg("Attesters must be 1..16 unique keys with a majority threshold")]
    InvalidAttesterSet,
    #[msg("Limits must satisfy 0 < min <= max per tx <= daily limit")]
    InvalidLimits,
    #[msg("The asset is disabled")]
    AssetDisabled,
    #[msg("Amount outside the per-transaction limits")]
    AmountOutOfRange,
    #[msg("Recipient is not a Degen account address")]
    InvalidRecipient,
    #[msg("Reason must be at most 256 bytes")]
    ReasonTooLong,
    #[msg("Amount must be positive")]
    InvalidAmount,
    #[msg("Daily release limit exceeded")]
    DailyLimitExceeded,
    #[msg("The previous instruction must be an Ed25519 signature check")]
    MissingSignatures,
    #[msg("Malformed Ed25519 instruction")]
    MalformedSignatures,
    #[msg("A signature covers a different message")]
    WrongMessage,
    #[msg("A signature is not from a current attester")]
    NotAttester,
    #[msg("Two signatures from the same attester")]
    DuplicateSigner,
    #[msg("Not enough attester signatures")]
    NotEnoughSignatures,
    #[msg("Arithmetic overflow")]
    Overflow,
}
