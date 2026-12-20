// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {DegenBridge} from "../src/DegenBridge.sol";
import {BridgeTest} from "./utils/BridgeTest.sol";
import {vm} from "./utils/Vm.sol";

contract DegenBridgeFuzzTest is BridgeTest {
    function testFuzz_DepositRange(uint256 amount) public {
        amount = _bound(amount, 0, 2 * USDC_MAX);
        uint256 before = usdc.balanceOf(user);
        if (amount < USDC_MIN || amount > USDC_MAX) {
            vm.expectRevert(
                abi.encodeWithSelector(DegenBridge.AmountOutOfRange.selector, amount, USDC_MIN, USDC_MAX)
            );
            vm.prank(user);
            bridge.deposit(address(usdc), amount, RECIPIENT);
        } else {
            vm.prank(user);
            bridge.deposit(address(usdc), amount, RECIPIENT);
            vm.assertEq(usdc.balanceOf(user), before - amount, "debited exactly");
            vm.assertEq(usdc.balanceOf(address(bridge)), amount, "locked exactly");
        }
    }

    /// Any single-character change to a valid recipient must break it (bech32 detects every 1-char error).
    function testFuzz_RecipientMutation(uint256 pos, uint8 ch) public view {
        bytes memory r = bytes(RECIPIENT);
        pos = _bound(pos, 0, r.length - 1);
        vm.assume(bytes1(ch) != r[pos]);
        r[pos] = bytes1(ch);
        vm.assertFalse(bridge.isValidRecipient(string(r)), "mutated recipient accepted");
    }

    function testFuzz_RecipientLength(bytes memory junk) public view {
        vm.assume(junk.length != bytes(RECIPIENT).length);
        vm.assertFalse(bridge.isValidRecipient(string(junk)), "wrong length accepted");
    }

    /// Releases pay exactly the signed amount and never twice, whatever the id, amount and payee.
    function testFuzz_ReleasePaysExactlyOnce(uint256 id, uint96 amount, address to) public {
        vm.assume(to != address(0) && to.code.length == 0 && uint160(to) > 0xffff && to != address(bridge));
        uint256 amt = _bound(amount, 1, USDC_MAX);
        _fund(0, USDC_MAX);
        bytes[] memory s = _signed(id, address(usdc), to, amt);
        uint256 before = usdc.balanceOf(to);
        bridge.release(id, address(usdc), to, amt, s);
        vm.assertEq(usdc.balanceOf(to) - before, amt, "paid");
        vm.expectRevert(abi.encodeWithSelector(DegenBridge.AlreadyReleased.selector, id));
        bridge.release(id, address(usdc), to, amt, s);
    }

    /// Signatures over any other field never release.
    function testFuzz_TamperedFieldIsRejected(uint256 id, uint8 field, uint96 delta) public {
        vm.assume(delta != 0);
        _fund(0, USDC_MAX);
        uint256 amt = 10e6;
        bytes[] memory s = _signed(id, address(usdc), payee, amt);
        uint8 f = field % 3;
        uint256 badId = f == 0 ? id ^ uint256(delta) : id;
        address badTo = f == 1 ? address(uint160(payee) ^ uint160(uint256(delta))) : payee;
        uint256 badAmt = f == 2 ? _bound(uint256(delta) ^ amt, 1, USDC_MAX) : amt;
        vm.assume(!(badId == id && badTo == payee && badAmt == amt) && badTo != address(0));
        vm.expectRevert();
        bridge.release(badId, address(usdc), badTo, badAmt, s);
    }

    /// Random attester sets either satisfy the majority rule or are refused.
    function testFuzz_AttesterSetRules(uint8 n, uint8 t) public {
        uint256 count = _bound(n, 0, 20);
        address[] memory list = new address[](count);
        for (uint256 i; i < count; ++i) {
            list[i] = vm.addr(1000 + i);
        }
        bool ok = count > 0 && count <= 16 && t > 0 && t <= count && 2 * uint256(t) > count;
        vm.prank(admin);
        if (!ok) vm.expectRevert(DegenBridge.InvalidAttesterSet.selector);
        bridge.setAttesters(list, t);
        if (ok) vm.assertEq(bridge.threshold(), t, "threshold");
    }
}
