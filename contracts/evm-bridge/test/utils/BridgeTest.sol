// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {DegenBridge} from "../../src/DegenBridge.sol";
import {TestToken} from "../../src/TestToken.sol";
import {vm} from "./Vm.sol";

/// @notice Shared fixture: 3 attesters (threshold 2), a guardian, an admin, a 6-decimals token and native ETH.
/// Keys are TEST ONLY.
abstract contract BridgeTest {
    // Degen account from packages/config/vectors/bridge.json ("valid account").
    string internal constant RECIPIENT = "maw1vewsdxxmeraett7ztsaym88jsrv85kzm09u76l";

    uint256 internal constant ATTESTER_1 = 0xA11;
    uint256 internal constant ATTESTER_2 = 0xA12;
    uint256 internal constant ATTESTER_3 = 0xA13;
    uint256 internal constant OUTSIDER = 0xBAD;

    address internal admin = address(0xAD);
    address internal guardianAddr = address(0x6A);
    address internal user = address(0xB0B);
    address internal payee = address(0xCAFE);

    DegenBridge internal bridge;
    TestToken internal usdc;

    uint256 internal constant ETH_MIN = 1e15;
    uint256 internal constant ETH_MAX = 1e18;
    uint256 internal constant ETH_DAILY = 10e18;
    uint256 internal constant USDC_MIN = 1e6;
    uint256 internal constant USDC_MAX = 10_000e6;
    uint256 internal constant USDC_DAILY = 100_000e6;

    function setUp() public virtual {
        string memory chainJson = vm.readFile(string.concat(vm.projectRoot(), "/../../packages/config/chain.json"));
        string memory prefix = vm.parseJsonString(chainJson, ".bech32Prefix");
        string memory codename = vm.parseJsonString(chainJson, ".codename");
        bridge = new DegenBridge(
            string.concat(_upper(codename), "_BRIDGE_V1"), prefix, admin, guardianAddr, _attesterAddrs(), 2
        );
        usdc = new TestToken("Test USDC", "USDC", 6, address(this));
        vm.startPrank(admin);
        bridge.setAsset(address(0), true, ETH_MIN, ETH_MAX, ETH_DAILY);
        bridge.setAsset(address(usdc), true, USDC_MIN, USDC_MAX, USDC_DAILY);
        vm.stopPrank();
        vm.label(address(bridge), "bridge");
        vm.label(address(usdc), "usdc");
        vm.deal(user, 100 ether);
        usdc.mint(user, 1_000_000e6);
        vm.prank(user);
        usdc.approve(address(bridge), type(uint256).max);
    }

    function _attesterAddrs() internal pure returns (address[] memory a) {
        a = new address[](3);
        a[0] = vm.addr(ATTESTER_1);
        a[1] = vm.addr(ATTESTER_2);
        a[2] = vm.addr(ATTESTER_3);
    }

    function _sig(uint256 key, bytes32 digest) internal pure returns (bytes memory) {
        bytes32 h = keccak256(abi.encodePacked("\x19Ethereum Signed Message:\n32", digest));
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(key, h);
        return abi.encodePacked(r, s, v);
    }

    function _sigs(bytes32 digest, uint256 k1, uint256 k2) internal pure returns (bytes[] memory s) {
        s = new bytes[](2);
        s[0] = _sig(k1, digest);
        s[1] = _sig(k2, digest);
    }

    function _signed(uint256 id, address token, address to, uint256 amount) internal view returns (bytes[] memory) {
        return _sigs(bridge.releaseDigest(id, token, to, amount), ATTESTER_1, ATTESTER_2);
    }

    /// @dev Locks liquidity so releases have something to pay out.
    function _fund(uint256 eth, uint256 tokens) internal {
        vm.startPrank(user);
        uint256 left = eth;
        while (left > 0) {
            uint256 part = left > ETH_MAX ? ETH_MAX : left;
            if (part < ETH_MIN) part = ETH_MIN;
            bridge.depositNative{value: part}(RECIPIENT);
            left = left > part ? left - part : 0;
        }
        left = tokens;
        while (left > 0) {
            uint256 part = left > USDC_MAX ? USDC_MAX : left;
            if (part < USDC_MIN) part = USDC_MIN;
            bridge.deposit(address(usdc), part, RECIPIENT);
            left = left > part ? left - part : 0;
        }
        vm.stopPrank();
    }

    function _bound(uint256 x, uint256 lo, uint256 hi) internal pure returns (uint256) {
        if (hi <= lo) return lo;
        return lo + (x % (hi - lo + 1));
    }

    function _upper(string memory s) internal pure returns (string memory) {
        bytes memory b = bytes(s);
        for (uint256 i; i < b.length; ++i) {
            if (b[i] >= "a" && b[i] <= "z") b[i] = bytes1(uint8(b[i]) - 32);
        }
        return string(b);
    }
}
