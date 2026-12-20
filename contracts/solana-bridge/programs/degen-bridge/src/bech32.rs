//! Degen account check for deposit recipients: lowercase BIP-173 bech32 with the configured prefix and a 20-byte
//! payload. Same rules as `isValidRecipient` in DegenBridge.sol and the x/bridge vectors.

const CHARSET: &[u8; 32] = b"qpzry9x8gf2tvdw0s3jn54khce6mua7l";
const GEN: [u32; 5] = [0x3b6a57b2, 0x26508e6d, 0x1ea119fa, 0x3d4233dd, 0x2a1462b3];

fn polymod_step(chk: u32, v: u8) -> u32 {
    let top = chk >> 25;
    let mut c = ((chk & 0x1ff_ffff) << 5) ^ v as u32;
    for (i, g) in GEN.iter().enumerate() {
        if (top >> i) & 1 == 1 {
            c ^= g;
        }
    }
    c
}

fn charset_index(c: u8) -> Option<u8> {
    CHARSET.iter().position(|&x| x == c).map(|i| i as u8)
}

/// True when `prefix` is 1..32 lowercase ASCII letters.
pub fn valid_prefix(prefix: &str) -> bool {
    !prefix.is_empty() && prefix.len() <= crate::state::MAX_PREFIX && prefix.bytes().all(|b| b.is_ascii_lowercase())
}

/// True for a Degen account address (20-byte payload) with `prefix`.
pub fn is_account_address(addr: &str, prefix: &str) -> bool {
    let a = addr.as_bytes();
    let h = prefix.len();
    if a.len() != h + 39 || !a.starts_with(prefix.as_bytes()) || a[h] != b'1' {
        return false;
    }
    let mut chk: u32 = 1;
    for &b in prefix.as_bytes() {
        chk = polymod_step(chk, b >> 5);
    }
    chk = polymod_step(chk, 0);
    for &b in prefix.as_bytes() {
        chk = polymod_step(chk, b & 31);
    }
    for &b in &a[h + 1..] {
        match charset_index(b) {
            Some(v) => chk = polymod_step(chk, v),
            None => return false,
        }
    }
    chk == 1
}

#[cfg(test)]
mod tests {
    use super::*;

    fn repo_json(rel: &str) -> serde_json::Value {
        let path = format!("{}/../../../../{}", env!("CARGO_MANIFEST_DIR"), rel);
        serde_json::from_str(&std::fs::read_to_string(path).unwrap()).unwrap()
    }

    #[test]
    fn matches_shared_vectors() {
        let prefix = repo_json("packages/config/chain.json")["bech32Prefix"].as_str().unwrap().to_string();
        let v = repo_json("packages/config/vectors/bridge.json");
        let cases = v["recipients"].as_array().unwrap();
        assert!(cases.len() >= 10);
        for c in cases {
            let addr = c["address"].as_str().unwrap();
            let valid = c["valid"].as_bool().unwrap();
            assert_eq!(is_account_address(addr, &prefix), valid, "{}", c["name"]);
        }
    }

    #[test]
    fn prefix_rules() {
        assert!(valid_prefix("abc"));
        assert!(!valid_prefix(""));
        assert!(!valid_prefix("Degen"));
        assert!(!valid_prefix("deg3n"));
        assert!(!valid_prefix(&"a".repeat(33)));
    }
}
