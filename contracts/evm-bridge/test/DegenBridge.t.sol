// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {Ownable} from "@openzeppelin/contracts/access/Ownable.sol";
import {Pausable} from "@openzeppelin/contracts/utils/Pausable.sol";
import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";
import {DegenBridge} from "../src/DegenBridge.sol";
import {BridgeTest} from "./utils/BridgeTest.sol";
import {vm} from "./utils/Vm.sol";

/// @dev Moves 1% less than asked: the bridge must refuse it.
contract FeeToken is ERC20 {
    constructor() ERC20("Fee", "FEE") {
        _mint(msg.sender, 1e30);
    }

    function _update(address from, address to, uint256 value) internal override {
        if (from != address(0) && to != address(0)) {
            uint256 fee = value / 100;
            super._update(from, address(0xdead), fee);
            value -= fee;
        }
        super._update(from, to, value);
    }
}

/// @dev Re-enters `release` from its receive hook.
contract Reenterer {
    DegenBridge internal immutable bridge;
    bytes[] internal sigs;
    uint256 internal id;
    bool public reentered;

    constructor(DegenBridge b) {
        bridge = b;
    }

    function arm(uint256 id_, bytes[] memory s) external {
        id = id_;
        sigs = s;
    }

    receive() external payable {
        if (!reentered) {
            reentered = true;
            bridge.release(id + 1, address(0), address(this), msg.value, sigs);
        }
    }
}

contract DegenBridgeTest is BridgeTest {
    event Deposit(
        uint256 indexed nonce, address indexed token, address indexed sender, string recipient, uint256 amount
    );
    event Released(uint256 indexed outboundId, address indexed token, address indexed recipient, uint256 amount);
    event BridgePaused(address indexed by, string reason);

    // ---------------------------------------------------------------- constructor and admin

    function test_ConstructorState() public view {
        vm.assertEq(bridge.domain(), "DEGEN_BRIDGE_V1", "domain");
        vm.assertEq(bridge.recipientPrefix(), "maw", "prefix");
        vm.assertEq(bridge.threshold(), 2, "threshold");
        vm.assertEq(bridge.attesters().length, 3, "attesters");
        vm.assertTrue(bridge.isAttester(vm.addr(ATTESTER_3)), "attester 3");
        vm.assertFalse(bridge.isAttester(vm.addr(OUTSIDER)), "outsider");
        vm.assertEq(bridge.owner(), admin, "owner");
        vm.assertEq(bridge.guardian(), guardianAddr, "guardian");
    }

    function test_ConstructorRejectsBadInput() public {
        address[] memory a = _attesterAddrs();
        vm.expectRevert(DegenBridge.InvalidDomain.selector);
        new DegenBridge("", "maw", admin, guardianAddr, a, 2);
        vm.expectRevert(DegenBridge.InvalidPrefix.selector);
        new DegenBridge("D", "Degen", admin, guardianAddr, a, 2);
        vm.expectRevert(DegenBridge.InvalidPrefix.selector);
        new DegenBridge("D", "", admin, guardianAddr, a, 2);
        vm.expectRevert(DegenBridge.ZeroAddress.selector);
        new DegenBridge("D", "maw", admin, address(0), a, 2);
        vm.expectRevert(abi.encodeWithSelector(Ownable.OwnableInvalidOwner.selector, address(0)));
        new DegenBridge("D", "maw", address(0), guardianAddr, a, 2);
    }

    function test_SetAttestersRules() public {
        address[] memory a = _attesterAddrs();
        vm.startPrank(admin);
        // Majority: 1 of 3 is not enough.
        vm.expectRevert(DegenBridge.InvalidAttesterSet.selector);
        bridge.setAttesters(a, 1);
        vm.expectRevert(DegenBridge.InvalidAttesterSet.selector);
        bridge.setAttesters(a, 4);
        address[] memory dup = new address[](2);
        dup[0] = a[0];
        dup[1] = a[0];
        vm.expectRevert(DegenBridge.InvalidAttesterSet.selector);
        bridge.setAttesters(dup, 2);
        address[] memory zero = new address[](1);
        vm.expectRevert(DegenBridge.InvalidAttesterSet.selector);
        bridge.setAttesters(zero, 1);
        vm.expectRevert(DegenBridge.InvalidAttesterSet.selector);
        bridge.setAttesters(new address[](17), 9);

        // Rotation: attester 3 replaced by the outsider; old slots are cleared.
        a[2] = vm.addr(OUTSIDER);
        bridge.setAttesters(a, 3);
        vm.stopPrank();
        vm.assertFalse(bridge.isAttester(vm.addr(ATTESTER_3)), "rotated out");
        vm.assertTrue(bridge.isAttester(vm.addr(OUTSIDER)), "rotated in");
        vm.assertEq(bridge.threshold(), 3, "threshold");

        vm.prank(user);
        vm.expectRevert(abi.encodeWithSelector(Ownable.OwnableUnauthorizedAccount.selector, user));
        bridge.setAttesters(a, 2);
    }

    function test_SetAssetRules() public {
        vm.startPrank(admin);
        vm.expectRevert(DegenBridge.InvalidLimits.selector);
        bridge.setAsset(address(usdc), true, 0, 1, 1);
        vm.expectRevert(DegenBridge.InvalidLimits.selector);
        bridge.setAsset(address(usdc), true, 2, 1, 1);
        vm.expectRevert(DegenBridge.InvalidLimits.selector);
        bridge.setAsset(address(usdc), true, 1, 2, 1);
        vm.stopPrank();
        vm.prank(user);
        vm.expectRevert(abi.encodeWithSelector(Ownable.OwnableUnauthorizedAccount.selector, user));
        bridge.setAsset(address(usdc), true, 1, 1, 1);
    }

    function test_OwnershipIsTwoStep() public {
        vm.prank(admin);
        bridge.transferOwnership(user);
        vm.assertEq(bridge.owner(), admin, "still admin");
        vm.prank(user);
        bridge.acceptOwnership();
        vm.assertEq(bridge.owner(), user, "accepted");
    }

    // ---------------------------------------------------------------- deposits

    function test_DepositNativeEmitsEvent() public {
        vm.expectEmit(address(bridge));
        emit Deposit(1, address(0), user, RECIPIENT, 1e17);
        vm.prank(user);
        uint256 nonce = bridge.depositNative{value: 1e17}(RECIPIENT);
        vm.assertEq(nonce, 1, "nonce");
        vm.assertEq(address(bridge).balance, 1e17, "locked");
    }

    function test_DepositTokenEmitsEventAndNoncesIncrease() public {
        vm.startPrank(user);
        bridge.depositNative{value: ETH_MIN}(RECIPIENT);
        vm.expectEmit(address(bridge));
        emit Deposit(2, address(usdc), user, RECIPIENT, 5e6);
        uint256 nonce = bridge.deposit(address(usdc), 5e6, RECIPIENT);
        vm.stopPrank();
        vm.assertEq(nonce, 2, "nonce");
        vm.assertEq(usdc.balanceOf(address(bridge)), 5e6, "locked");
    }

    function test_DepositChecks() public {
        vm.startPrank(user);
        vm.expectRevert(abi.encodeWithSelector(DegenBridge.AmountOutOfRange.selector, ETH_MIN - 1, ETH_MIN, ETH_MAX));
        bridge.depositNative{value: ETH_MIN - 1}(RECIPIENT);
        vm.expectRevert(abi.encodeWithSelector(DegenBridge.AmountOutOfRange.selector, ETH_MAX + 1, ETH_MIN, ETH_MAX));
        bridge.depositNative{value: ETH_MAX + 1}(RECIPIENT);
        vm.expectRevert(DegenBridge.InvalidRecipient.selector);
        bridge.depositNative{value: ETH_MIN}("maw1vewsdxxmeraett7ztsaym88jsrv85kzm97r32q");
        vm.expectRevert(DegenBridge.UseDepositNative.selector);
        bridge.deposit(address(0), ETH_MIN, RECIPIENT);
        vm.expectRevert(abi.encodeWithSelector(DegenBridge.AssetNotEnabled.selector, address(0x1234)));
        bridge.deposit(address(0x1234), 1, RECIPIENT);
        vm.stopPrank();

        vm.prank(admin);
        bridge.setAsset(address(usdc), false, USDC_MIN, USDC_MAX, USDC_DAILY);
        vm.prank(user);
        vm.expectRevert(abi.encodeWithSelector(DegenBridge.AssetNotEnabled.selector, address(usdc)));
        bridge.deposit(address(usdc), USDC_MIN, RECIPIENT);
    }

    function test_DepositRefusesFeeOnTransferTokens() public {
        FeeToken fee = new FeeToken();
        vm.prank(admin);
        bridge.setAsset(address(fee), true, 1, 1e24, 1e25);
        fee.approve(address(bridge), type(uint256).max);
        vm.expectRevert(abi.encodeWithSelector(DegenBridge.UnsupportedToken.selector, address(fee)));
        bridge.deposit(address(fee), 1e18, RECIPIENT);
    }

    function test_DirectEtherTransferIsRefused() public {
        vm.prank(user);
        (bool ok,) = address(bridge).call{value: 1 ether}("");
        vm.assertFalse(ok, "plain transfer must fail");
    }

    // ---------------------------------------------------------------- releases

    function test_ReleaseNativeWithTwoOfThree() public {
        _fund(2 ether, 0);
        bytes[] memory s = _sigs(bridge.releaseDigest(7, address(0), payee, 1 ether), ATTESTER_3, ATTESTER_1);
        vm.expectEmit(address(bridge));
        emit Released(7, address(0), payee, 1 ether);
        bridge.release(7, address(0), payee, 1 ether, s);
        vm.assertEq(payee.balance, 1 ether, "paid");
        vm.assertTrue(bridge.released(7), "marked");
    }

    function test_ReleaseTokenWithAllThree() public {
        _fund(0, 50e6);
        bytes32 d = bridge.releaseDigest(1, address(usdc), payee, 50e6);
        bytes[] memory s = new bytes[](3);
        s[0] = _sig(ATTESTER_1, d);
        s[1] = _sig(ATTESTER_2, d);
        s[2] = _sig(ATTESTER_3, d);
        bridge.release(1, address(usdc), payee, 50e6, s);
        vm.assertEq(usdc.balanceOf(payee), 50e6, "paid");
    }

    function test_ReleaseIsOneShot() public {
        _fund(2 ether, 0);
        bytes[] memory s = _signed(3, address(0), payee, 1 ether);
        bridge.release(3, address(0), payee, 1 ether, s);
        vm.expectRevert(abi.encodeWithSelector(DegenBridge.AlreadyReleased.selector, 3));
        bridge.release(3, address(0), payee, 1 ether, s);
    }

    function test_ReleaseSignatureChecks() public {
        _fund(2 ether, 0);
        bytes32 d = bridge.releaseDigest(9, address(0), payee, 1 ether);

        bytes[] memory one = new bytes[](1);
        one[0] = _sig(ATTESTER_1, d);
        vm.expectRevert(abi.encodeWithSelector(DegenBridge.NotEnoughSignatures.selector, 1, 2));
        bridge.release(9, address(0), payee, 1 ether, one);

        bytes[] memory dup = _sigs(d, ATTESTER_1, ATTESTER_1);
        vm.expectRevert(abi.encodeWithSelector(DegenBridge.DuplicateSigner.selector, vm.addr(ATTESTER_1)));
        bridge.release(9, address(0), payee, 1 ether, dup);

        bytes[] memory outsider = _sigs(d, ATTESTER_1, OUTSIDER);
        vm.expectRevert(abi.encodeWithSelector(DegenBridge.NotAttester.selector, vm.addr(OUTSIDER)));
        bridge.release(9, address(0), payee, 1 ether, outsider);

        // Signed for a different amount: recovers to some other address.
        bytes[] memory other = _signed(9, address(0), payee, 2 ether);
        vm.expectRevert();
        bridge.release(9, address(0), payee, 1 ether, other);

        // High-s twin of a valid signature (malleability) is refused.
        bytes[] memory high = _signed(9, address(0), payee, 1 ether);
        high[1] = _flipS(high[1]);
        vm.expectRevert(abi.encodeWithSelector(DegenBridge.InvalidSignature.selector, 1));
        bridge.release(9, address(0), payee, 1 ether, high);

        bytes[] memory short = _signed(9, address(0), payee, 1 ether);
        short[0] = abi.encodePacked(bytes32(0), bytes32(0));
        vm.expectRevert(abi.encodeWithSelector(DegenBridge.InvalidSignature.selector, 0));
        bridge.release(9, address(0), payee, 1 ether, short);
    }

    function test_ReleaseIsBoundToChainAndContract() public {
        _fund(2 ether, 0);
        bytes[] memory s = _signed(4, address(0), payee, 1 ether);
        uint256 original = block.chainid;
        vm.chainId(original + 1);
        vm.expectRevert();
        bridge.release(4, address(0), payee, 1 ether, s);
        vm.chainId(original);
        bridge.release(4, address(0), payee, 1 ether, s);
    }

    function test_ReleaseChecks() public {
        _fund(2 ether, 0);
        vm.expectRevert(DegenBridge.ZeroAddress.selector);
        bridge.release(1, address(0), address(0), 1, new bytes[](0));
        vm.expectRevert(DegenBridge.InvalidAmount.selector);
        bridge.release(1, address(0), payee, 0, new bytes[](0));
        vm.expectRevert(abi.encodeWithSelector(DegenBridge.AssetNotRegistered.selector, address(0x1234)));
        bridge.release(1, address(0x1234), payee, 1, new bytes[](0));

        // A disabled asset still releases: the withdrawal is already burned on the Degen chain.
        vm.prank(admin);
        bridge.setAsset(address(0), false, ETH_MIN, ETH_MAX, ETH_DAILY);
        bridge.release(1, address(0), payee, 1 ether, _signed(1, address(0), payee, 1 ether));
        vm.assertEq(payee.balance, 1 ether, "paid");
    }

    function test_ReleaseDailyWindow() public {
        _fund(ETH_DAILY + 2 ether, 0);
        for (uint256 i = 1; i <= 10; ++i) {
            bridge.release(i, address(0), payee, 1 ether, _signed(i, address(0), payee, 1 ether));
        }
        bytes[] memory s = _signed(11, address(0), payee, 1 ether);
        vm.expectRevert(
            abi.encodeWithSelector(DegenBridge.DailyLimitExceeded.selector, address(0), ETH_DAILY, 1 ether, ETH_DAILY)
        );
        bridge.release(11, address(0), payee, 1 ether, s);
        vm.warp(block.timestamp + 1 days);
        bridge.release(11, address(0), payee, 1 ether, s);
        vm.assertEq(payee.balance, 11 ether, "paid");
    }

    function test_ReleaseBlocksReentrancy() public {
        _fund(3 ether, 0);
        Reenterer r = new Reenterer(bridge);
        bytes[] memory inner = _signed(2, address(0), address(r), 1 ether);
        r.arm(1, inner);
        bytes[] memory outer = _signed(1, address(0), address(r), 1 ether);
        // The inner call hits the guard, the receive hook bubbles it up and the outer release reverts.
        vm.expectRevert(DegenBridge.NativeTransferFailed.selector);
        bridge.release(1, address(0), address(r), 1 ether, outer);
        vm.assertFalse(bridge.released(1), "rolled back");
    }

    // ---------------------------------------------------------------- pause

    function test_PauseStopsDepositsAndReleases() public {
        _fund(2 ether, 0);
        vm.expectEmit(address(bridge));
        emit BridgePaused(guardianAddr, "supply mismatch");
        vm.prank(guardianAddr);
        bridge.pause("supply mismatch");

        vm.prank(user);
        vm.expectRevert(Pausable.EnforcedPause.selector);
        bridge.depositNative{value: ETH_MIN}(RECIPIENT);
        bytes[] memory s = _signed(1, address(0), payee, 1 ether);
        vm.expectRevert(Pausable.EnforcedPause.selector);
        bridge.release(1, address(0), payee, 1 ether, s);

        // The owner may not unpause; only the guardian.
        vm.prank(admin);
        vm.expectRevert(abi.encodeWithSelector(DegenBridge.NotGuardian.selector, admin));
        bridge.unpause();
        vm.prank(guardianAddr);
        bridge.unpause();
        bridge.release(1, address(0), payee, 1 ether, s);
    }

    function test_PauseRights() public {
        vm.prank(user);
        vm.expectRevert(abi.encodeWithSelector(DegenBridge.NotGuardian.selector, user));
        bridge.pause("x");
        vm.prank(admin);
        bridge.pause("owner may pause");
        vm.assertTrue(bridge.paused(), "paused");
        vm.prank(guardianAddr);
        vm.expectRevert(Pausable.EnforcedPause.selector);
        bridge.pause("again");
        vm.prank(guardianAddr);
        vm.expectRevert(DegenBridge.ReasonTooLong.selector);
        bridge.pause(string(new bytes(257)));
    }

    function _flipS(bytes memory sig) internal pure returns (bytes memory) {
        bytes32 r;
        bytes32 s;
        uint8 v;
        assembly {
            r := mload(add(sig, 32))
            s := mload(add(sig, 64))
            v := byte(0, mload(add(sig, 96)))
        }
        uint256 n = 0xFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFEBAAEDCE6AF48A03BBFD25E8CD0364141;
        return abi.encodePacked(r, bytes32(n - uint256(s)), v == 27 ? uint8(28) : uint8(27));
    }
}
