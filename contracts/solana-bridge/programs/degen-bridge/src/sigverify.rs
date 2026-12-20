//! Attester signatures through instruction introspection: the transaction carries one Ed25519 program instruction
//! right before `release`, holding the attesters' signatures over the release message. The runtime has already
//! verified every signature in it; this module checks that each one is from a distinct current attester and covers
//! exactly the expected message, with all data inside that instruction.

use anchor_lang::prelude::*;
use anchor_lang::solana_program::instruction::Instruction;

use crate::error::BridgeError;

const HEADER: usize = 2;
const OFFSETS_LEN: usize = 14;
const PUBKEY_LEN: usize = 32;
const SIGNATURE_LEN: usize = 64;
const THIS_INSTRUCTION: u16 = u16::MAX;

/// The native Ed25519 signature verification program.
pub const ED25519_PROGRAM_ID: Pubkey = pubkey!("Ed25519SigVerify111111111111111111111111111");

/// Borsh release message: `{ domain: String, program_id, outbound_id: u64, mint, recipient, amount: u64 }`
/// (vectors/bridge.json `solana[].messageHex`).
pub fn release_message(
    domain: &str,
    program_id: &Pubkey,
    outbound_id: u64,
    mint: &Pubkey,
    recipient: &Pubkey,
    amount: u64,
) -> Vec<u8> {
    let mut m = Vec::with_capacity(4 + domain.len() + 32 + 8 + 32 + 32 + 8);
    m.extend_from_slice(&(domain.len() as u32).to_le_bytes());
    m.extend_from_slice(domain.as_bytes());
    m.extend_from_slice(program_id.as_ref());
    m.extend_from_slice(&outbound_id.to_le_bytes());
    m.extend_from_slice(mint.as_ref());
    m.extend_from_slice(recipient.as_ref());
    m.extend_from_slice(&amount.to_le_bytes());
    m
}

fn u16_at(data: &[u8], at: usize) -> Result<u16> {
    let b = data.get(at..at + 2).ok_or(BridgeError::MalformedSignatures)?;
    Ok(u16::from_le_bytes([b[0], b[1]]))
}

fn slice(data: &[u8], offset: u16, len: usize) -> Result<&[u8]> {
    let start = offset as usize;
    data.get(start..start + len).ok_or_else(|| error!(BridgeError::MalformedSignatures))
}

/// Number of distinct attesters that signed `message` in `ix`. Fails on anything unexpected: another program,
/// accounts, data outside the instruction, a foreign message, a non-attester or a repeated attester.
pub fn count_attester_signatures(ix: &Instruction, message: &[u8], attesters: &[Pubkey]) -> Result<usize> {
    require_keys_eq!(ix.program_id, ED25519_PROGRAM_ID, BridgeError::MissingSignatures);
    require!(ix.accounts.is_empty(), BridgeError::MalformedSignatures);
    let data = &ix.data;
    require!(data.len() >= HEADER, BridgeError::MalformedSignatures);
    let n = data[0] as usize;
    require!(n > 0 && data.len() >= HEADER + n * OFFSETS_LEN, BridgeError::MalformedSignatures);

    let mut seen: u32 = 0;
    for i in 0..n {
        let o = HEADER + i * OFFSETS_LEN;
        let sig_off = u16_at(data, o)?;
        let sig_ix = u16_at(data, o + 2)?;
        let pk_off = u16_at(data, o + 4)?;
        let pk_ix = u16_at(data, o + 6)?;
        let msg_off = u16_at(data, o + 8)?;
        let msg_len = u16_at(data, o + 10)?;
        let msg_ix = u16_at(data, o + 12)?;
        require!(
            sig_ix == THIS_INSTRUCTION && pk_ix == THIS_INSTRUCTION && msg_ix == THIS_INSTRUCTION,
            BridgeError::MalformedSignatures
        );
        slice(data, sig_off, SIGNATURE_LEN)?;
        let pk = Pubkey::new_from_array(
            slice(data, pk_off, PUBKEY_LEN)?.try_into().map_err(|_| error!(BridgeError::MalformedSignatures))?,
        );
        require!(slice(data, msg_off, msg_len as usize)? == message, BridgeError::WrongMessage);
        let slot = attesters.iter().position(|a| *a == pk).ok_or(BridgeError::NotAttester)?;
        let bit = 1u32 << slot;
        require!(seen & bit == 0, BridgeError::DuplicateSigner);
        seen |= bit;
    }
    Ok(seen.count_ones() as usize)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn repo_json(rel: &str) -> serde_json::Value {
        let path = format!("{}/../../../../{}", env!("CARGO_MANIFEST_DIR"), rel);
        serde_json::from_str(&std::fs::read_to_string(path).unwrap()).unwrap()
    }

    fn key(s: &str) -> Pubkey {
        Pubkey::new_from_array(bs58::decode(s).into_vec().unwrap().try_into().unwrap())
    }

    /// One Ed25519 instruction: header, offsets, then per signature its key and signature, then one shared message.
    fn build(sigs: &[(Pubkey, Vec<u8>)], message: &[u8]) -> Instruction {
        let n = sigs.len();
        let mut data = vec![n as u8, 0];
        let body_start = HEADER + n * OFFSETS_LEN;
        let msg_off = body_start + n * (PUBKEY_LEN + SIGNATURE_LEN);
        for i in 0..n {
            let pk_off = body_start + i * (PUBKEY_LEN + SIGNATURE_LEN);
            let sig_off = pk_off + PUBKEY_LEN;
            for v in [sig_off as u16, u16::MAX, pk_off as u16, u16::MAX, msg_off as u16, message.len() as u16, u16::MAX] {
                data.extend_from_slice(&v.to_le_bytes());
            }
        }
        for (pk, sig) in sigs {
            data.extend_from_slice(pk.as_ref());
            data.extend_from_slice(sig);
        }
        data.extend_from_slice(message);
        Instruction { program_id: ED25519_PROGRAM_ID, accounts: vec![], data }
    }

    #[test]
    fn message_matches_vectors() {
        let v = repo_json("packages/config/vectors/bridge.json");
        let domain = v["domain"].as_str().unwrap();
        let cases = v["solana"].as_array().unwrap();
        assert!(cases.len() >= 4);
        for c in cases {
            let m = release_message(
                domain,
                &key(c["programId"].as_str().unwrap()),
                c["outboundId"].as_str().unwrap().parse().unwrap(),
                &key(c["mint"].as_str().unwrap()),
                &key(c["recipient"].as_str().unwrap()),
                c["amount"].as_str().unwrap().parse().unwrap(),
            );
            assert_eq!(hex::encode(&m), c["messageHex"].as_str().unwrap(), "{}", c["name"]);
        }
    }

    fn fixture() -> (Vec<u8>, Vec<Pubkey>, Vec<(Pubkey, Vec<u8>)>) {
        let v = repo_json("packages/config/vectors/bridge.json");
        let c = &v["solana"][0];
        let msg = hex::decode(c["messageHex"].as_str().unwrap()).unwrap();
        let sigs: Vec<(Pubkey, Vec<u8>)> = c["signatures"]
            .as_array()
            .unwrap()
            .iter()
            .map(|s| (key(s["signer"].as_str().unwrap()), hex::decode(s["signatureHex"].as_str().unwrap()).unwrap()))
            .collect();
        let attesters = sigs.iter().map(|s| s.0).collect();
        (msg, attesters, sigs)
    }

    #[test]
    fn counts_distinct_attesters() {
        let (msg, attesters, sigs) = fixture();
        assert_eq!(count_attester_signatures(&build(&sigs[..2], &msg), &msg, &attesters).unwrap(), 2);
        assert_eq!(count_attester_signatures(&build(&sigs, &msg), &msg, &attesters).unwrap(), 3);
    }

    #[test]
    fn rejects_bad_instructions() {
        let (msg, attesters, sigs) = fixture();
        let dup = vec![sigs[0].clone(), sigs[0].clone()];
        assert!(count_attester_signatures(&build(&dup, &msg), &msg, &attesters).is_err());
        let mut other = msg.clone();
        other[msg.len() - 1] ^= 1;
        assert!(count_attester_signatures(&build(&sigs[..2], &other), &msg, &attesters).is_err());
        assert!(count_attester_signatures(&build(&sigs[..2], &msg), &msg, &attesters[1..]).is_err());

        let mut wrong_program = build(&sigs[..2], &msg);
        wrong_program.program_id = Pubkey::new_unique();
        assert!(count_attester_signatures(&wrong_program, &msg, &attesters).is_err());

        // Offsets pointing at another instruction are refused.
        let mut foreign = build(&sigs[..1], &msg);
        foreign.data[HEADER + 2] = 0;
        foreign.data[HEADER + 3] = 0;
        assert!(count_attester_signatures(&foreign, &msg, &attesters).is_err());

        // Truncated data is refused, never read out of bounds.
        let mut short = build(&sigs[..2], &msg);
        short.data.truncate(short.data.len() - 10);
        assert!(count_attester_signatures(&short, &msg, &attesters).is_err());

        let empty = Instruction { program_id: ED25519_PROGRAM_ID, accounts: vec![], data: vec![0, 0] };
        assert!(count_attester_signatures(&empty, &msg, &attesters).is_err());
    }
}
