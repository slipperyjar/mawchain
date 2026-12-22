// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {Ownable} from "@openzeppelin/contracts/access/Ownable.sol";
import {Ownable2Step} from "@openzeppelin/contracts/access/Ownable2Step.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {ECDSA} from "@openzeppelin/contracts/utils/cryptography/ECDSA.sol";
import {MessageHashUtils} from "@openzeppelin/contracts/utils/cryptography/MessageHashUtils.sol";
import {Pausable} from "@openzeppelin/contracts/utils/Pausable.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";

/// @title DegenBridge
/// @notice EVM side of the federated TESTNET bridge (P14). Deposits lock ETH or ERC-20 tokens and emit `Deposit`;
/// attesters watch the event and vote on the Degen chain, which mints the wrapped token. Withdrawals burn on the
/// Degen chain; once `threshold` attesters have signed the release payload anyone may call `release`.
/// @dev Testnet only: the security of the bridge is the honesty of `threshold` of the attesters. Do not send mainnet
/// assets. Release payload (01 §12): keccak256(abi.encode(string domain, uint256 chainId, address bridge,
/// uint256 outboundId, address token, address recipient, uint256 amount)), signed as an EIP-191 message.
contract DegenBridge is Ownable2Step, Pausable, ReentrancyGuard {
    using SafeERC20 for IERC20;

    /// @notice Native ETH is bridged as `token == address(0)`.
    address public constant NATIVE = address(0);
    /// @notice Same cap as `MaxAttesters` in x/bridge.
    uint256 public constant MAX_ATTESTERS = 16;
    /// @notice Release window length. The chain enforces its rolling 24 h limit first; this bucket is a second line.
    uint256 public constant WINDOW = 1 days;

    /// @dev Reverse lookup of the bech32 charset `qpzry9x8gf2tvdw0s3jn54khce6mua7l`; 0xff marks a foreign byte.
    bytes private constant BECH32_REV =
        hex"ffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffff0fff0a1115141a1e0705ffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffff1dff180d19090817ff12161f1b13ff010003100b1c0c0e060402ffffffffff";

    struct Asset {
        bool enabled;
        uint256 minAmount;
        uint256 maxPerTx;
        uint256 dailyLimit;
    }

    struct Window {
        uint64 start;
        uint192 used;
    }

    /// @notice Domain string of the release payload, `<CODENAME>_BRIDGE_V1`. Fixed at deploy.
    string public domain;
    /// @notice Bech32 prefix of Degen account addresses accepted as deposit recipients. Fixed at deploy.
    string public recipientPrefix;
    /// @notice May pause; the only key that may unpause.
    address public guardian;
    /// @notice Number of distinct attester signatures a release needs.
    uint256 public threshold;
    /// @notice Last deposit nonce; the first deposit gets 1.
    uint256 public depositNonce;

    mapping(address token => Asset) public assets;
    mapping(address token => Window) public releaseWindow;
    mapping(uint256 outboundId => bool) public released;

    address[] private _attesters;
    /// @dev 1-based slot of a current attester; 0 means "not an attester".
    mapping(address signer => uint256) private _slot;

    event Deposit(
        uint256 indexed nonce, address indexed token, address indexed sender, string recipient, uint256 amount
    );
    event Released(uint256 indexed outboundId, address indexed token, address indexed recipient, uint256 amount);
    event AttestersUpdated(address[] attesters, uint256 threshold);
    event AssetUpdated(
        address indexed token, bool enabled, uint256 minAmount, uint256 maxPerTx, uint256 dailyLimit
    );
    event GuardianUpdated(address indexed guardian);
    event BridgePaused(address indexed by, string reason);

    error ZeroAddress();
    error InvalidDomain();
    error InvalidPrefix();
    error InvalidAttesterSet();
    error InvalidLimits();
    error NotGuardian(address caller);
    error AssetNotEnabled(address token);
    error AssetNotRegistered(address token);
    error AmountOutOfRange(uint256 amount, uint256 minAmount, uint256 maxPerTx);
    error InvalidRecipient();
    error UseDepositNative();
    error UnsupportedToken(address token);
    error ReasonTooLong();
    error AlreadyReleased(uint256 outboundId);
    error InvalidAmount();
    error InvalidSignature(uint256 index);
    error NotAttester(address signer);
    error DuplicateSigner(address signer);
    error NotEnoughSignatures(uint256 valid, uint256 threshold);
    error DailyLimitExceeded(address token, uint256 used, uint256 amount, uint256 dailyLimit);
    error NativeTransferFailed();

    constructor(
        string memory domain_,
        string memory recipientPrefix_,
        address admin,
        address guardian_,
        address[] memory attesters_,
        uint256 threshold_
    ) Ownable(admin) {
        if (bytes(domain_).length == 0 || bytes(domain_).length > 64) revert InvalidDomain();
        _checkPrefix(bytes(recipientPrefix_));
        domain = domain_;
        recipientPrefix = recipientPrefix_;
        _setGuardian(guardian_);
        _setAttesters(attesters_, threshold_);
    }

    modifier onlyGuardian() {
        if (msg.sender != guardian) revert NotGuardian(msg.sender);
        _;
    }

    // ------------------------------------------------------------------ deposits

    /// @notice Locks `amount` of an ERC-20 token for `recipient` (a Degen account address). Approve first.
    /// Tokens that move less than `amount` (fee on transfer, rebasing) are refused.
    function deposit(address token, uint256 amount, string calldata recipient)
        external
        nonReentrant
        whenNotPaused
        returns (uint256 nonce)
    {
        if (token == NATIVE) revert UseDepositNative();
        _checkDeposit(token, amount, recipient);
        IERC20 t = IERC20(token);
        uint256 before = t.balanceOf(address(this));
        t.safeTransferFrom(msg.sender, address(this), amount);
        if (t.balanceOf(address(this)) - before != amount) revert UnsupportedToken(token);
        nonce = ++depositNonce;
        emit Deposit(nonce, token, msg.sender, recipient, amount);
    }

    /// @notice Locks the attached ETH for `recipient` (a Degen account address).
    function depositNative(string calldata recipient) external payable nonReentrant whenNotPaused returns (uint256 nonce) {
        _checkDeposit(NATIVE, msg.value, recipient);
        nonce = ++depositNonce;
        emit Deposit(nonce, NATIVE, msg.sender, recipient, msg.value);
    }

    function _checkDeposit(address token, uint256 amount, string calldata recipient) private view {
        Asset storage a = assets[token];
        if (!a.enabled) revert AssetNotEnabled(token);
        if (amount < a.minAmount || amount > a.maxPerTx) revert AmountOutOfRange(amount, a.minAmount, a.maxPerTx);
        if (!isValidRecipient(recipient)) revert InvalidRecipient();
    }

    // ------------------------------------------------------------------ releases

    /// @notice Pays out a withdrawal signed by at least `threshold` distinct attesters. Anyone may relay it.
    /// @param signatures 65-byte `r‖s‖v` EIP-191 signatures over `releaseDigest(...)`, in any order.
    /// @dev A disabled asset still releases (withdrawals already burned on the Degen chain); `pause` stops both sides.
    function release(
        uint256 outboundId,
        address token,
        address recipient,
        uint256 amount,
        bytes[] calldata signatures
    ) external nonReentrant whenNotPaused {
        if (released[outboundId]) revert AlreadyReleased(outboundId);
        if (recipient == address(0)) revert ZeroAddress();
        if (amount == 0) revert InvalidAmount();
        Asset storage a = assets[token];
        if (a.dailyLimit == 0) revert AssetNotRegistered(token);

        bytes32 digest = releaseDigest(outboundId, token, recipient, amount);
        _verify(MessageHashUtils.toEthSignedMessageHash(digest), signatures);

        Window storage w = releaseWindow[token];
        if (block.timestamp >= uint256(w.start) + WINDOW) {
            w.start = uint64(block.timestamp);
            w.used = 0;
        }
        uint256 used = w.used;
        if (used + amount > a.dailyLimit) revert DailyLimitExceeded(token, used, amount, a.dailyLimit);
        w.used = uint192(used + amount);

        released[outboundId] = true;
        emit Released(outboundId, token, recipient, amount);

        if (token == NATIVE) {
            (bool ok,) = recipient.call{value: amount}("");
            if (!ok) revert NativeTransferFailed();
        } else {
            IERC20(token).safeTransfer(recipient, amount);
        }
    }

    /// @notice The payload attesters sign for `outboundId` on this chain and contract.
    function releaseDigest(uint256 outboundId, address token, address recipient, uint256 amount)
        public
        view
        returns (bytes32)
    {
        return hashRelease(block.chainid, address(this), outboundId, token, recipient, amount);
    }

    /// @notice The release payload for an explicit chain id and bridge address (vectors, off-chain tooling).
    function hashRelease(
        uint256 chainId,
        address bridge,
        uint256 outboundId,
        address token,
        address recipient,
        uint256 amount
    ) public view returns (bytes32) {
        return keccak256(abi.encode(domain, chainId, bridge, outboundId, token, recipient, amount));
    }

    function _verify(bytes32 ethSignedHash, bytes[] calldata signatures) private view {
        uint256 seen;
        uint256 valid;
        for (uint256 i; i < signatures.length; ++i) {
            // tryRecover refuses lengths other than 65, high-s values and v outside {27, 28}.
            (address signer, ECDSA.RecoverError err,) = ECDSA.tryRecover(ethSignedHash, signatures[i]);
            if (err != ECDSA.RecoverError.NoError) revert InvalidSignature(i);
            uint256 slot = _slot[signer];
            if (slot == 0) revert NotAttester(signer);
            uint256 bit = 1 << slot;
            if (seen & bit != 0) revert DuplicateSigner(signer);
            seen |= bit;
            ++valid;
        }
        if (valid < threshold) revert NotEnoughSignatures(valid, threshold);
    }

    // ------------------------------------------------------------------ recipients

    /// @notice True for a lowercase bech32 (BIP-173) address with `recipientPrefix` and a 20-byte payload: a Degen
    /// account. Token addresses (32 bytes) and other prefixes are refused, like x/bridge does. Module accounts are
    /// 20 bytes too and pass here; x/bridge refuses them when the deposit is voted, so apps refuse them before the
    /// deposit is sent (SDK `moduleAccountName`).
    function isValidRecipient(string calldata recipient) public view returns (bool) {
        bytes calldata r = bytes(recipient);
        bytes memory hrp = bytes(recipientPrefix);
        uint256 h = hrp.length;
        // hrp + "1" + 32 data chars (160 bits) + 6 checksum chars.
        if (r.length != h + 39) return false;
        for (uint256 i; i < h; ++i) {
            if (r[i] != hrp[i]) return false;
        }
        if (r[h] != "1") return false;

        uint256 chk = 1;
        for (uint256 i; i < h; ++i) {
            chk = _polymod(chk) ^ (uint8(hrp[i]) >> 5);
        }
        chk = _polymod(chk);
        for (uint256 i; i < h; ++i) {
            chk = _polymod(chk) ^ (uint8(hrp[i]) & 31);
        }
        for (uint256 i = h + 1; i < r.length; ++i) {
            uint8 c = uint8(r[i]);
            if (c >= 128) return false;
            uint8 v = uint8(BECH32_REV[c]);
            if (v == 0xff) return false;
            chk = _polymod(chk) ^ v;
        }
        return chk == 1;
    }

    function _polymod(uint256 chk) private pure returns (uint256) {
        uint256 top = chk >> 25;
        chk = (chk & 0x1ffffff) << 5;
        if (top & 1 != 0) chk ^= 0x3b6a57b2;
        if (top & 2 != 0) chk ^= 0x26508e6d;
        if (top & 4 != 0) chk ^= 0x1ea119fa;
        if (top & 8 != 0) chk ^= 0x3d4233dd;
        if (top & 16 != 0) chk ^= 0x2a1462b3;
        return chk;
    }

    function _checkPrefix(bytes memory p) private pure {
        if (p.length == 0 || p.length > 83 - 39) revert InvalidPrefix();
        for (uint256 i; i < p.length; ++i) {
            if (p[i] < "a" || p[i] > "z") revert InvalidPrefix();
        }
    }

    // ------------------------------------------------------------------ admin

    /// @notice Current attester signers.
    function attesters() external view returns (address[] memory) {
        return _attesters;
    }

    function isAttester(address signer) external view returns (bool) {
        return _slot[signer] != 0;
    }

    /// @notice Replaces the attester set. Same rules as x/bridge params: 1..16 unique non-zero signers and a
    /// majority threshold (2 * threshold > n).
    function setAttesters(address[] calldata attesters_, uint256 threshold_) external onlyOwner {
        _setAttesters(attesters_, threshold_);
    }

    function _setAttesters(address[] memory list, uint256 t) private {
        uint256 n = list.length;
        if (n == 0 || n > MAX_ATTESTERS || t == 0 || t > n || 2 * t <= n) revert InvalidAttesterSet();
        for (uint256 i; i < _attesters.length; ++i) {
            delete _slot[_attesters[i]];
        }
        delete _attesters;
        for (uint256 i; i < n; ++i) {
            address s = list[i];
            if (s == address(0) || _slot[s] != 0) revert InvalidAttesterSet();
            _attesters.push(s);
            _slot[s] = i + 1;
        }
        threshold = t;
        emit AttestersUpdated(list, t);
    }

    /// @notice Registers or updates an asset. `0 < minAmount <= maxPerTx <= dailyLimit`.
    function setAsset(address token, bool enabled, uint256 minAmount, uint256 maxPerTx, uint256 dailyLimit)
        external
        onlyOwner
    {
        if (minAmount == 0 || minAmount > maxPerTx || maxPerTx > dailyLimit || dailyLimit > type(uint192).max) {
            revert InvalidLimits();
        }
        assets[token] = Asset(enabled, minAmount, maxPerTx, dailyLimit);
        emit AssetUpdated(token, enabled, minAmount, maxPerTx, dailyLimit);
    }

    function setGuardian(address guardian_) external onlyOwner {
        _setGuardian(guardian_);
    }

    function _setGuardian(address g) private {
        if (g == address(0)) revert ZeroAddress();
        guardian = g;
        emit GuardianUpdated(g);
    }

    /// @notice Stops deposits and releases. The guardian (attester auto-pause) or the owner may pause.
    function pause(string calldata reason) external {
        if (msg.sender != guardian && msg.sender != owner()) revert NotGuardian(msg.sender);
        if (bytes(reason).length > 256) revert ReasonTooLong();
        _pause();
        emit BridgePaused(msg.sender, reason);
    }

    /// @notice Only the guardian unpauses, after the incident is understood (runbook).
    function unpause() external onlyGuardian {
        _unpause();
    }
}
