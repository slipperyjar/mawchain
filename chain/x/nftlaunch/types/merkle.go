package types

import (
	"bytes"
	"crypto/sha256"
	"errors"
	"slices"

	"github.com/slipperyjar/degen-chain/chain/app/params"
)

// Allowlist merkle trees (01 §10):
//
//	leaf = sha256("degen-allowlist:" + bech32_address)
//	node = sha256(min(a, b) || max(a, b))        // sorted pair, bytewise
//
// The tree is built over the sorted, deduplicated leaves; an odd node at the end of a level is
// promoted to the next level unchanged. A proof is the list of siblings from the leaf up, so
// verification needs no left/right flags. Vector: packages/config/vectors/merkle.json.

// HashLength is the length of leaves, nodes and roots.
const HashLength = sha256.Size

// MaxProofLength bounds MsgMint.merkle_proof: enough for 2^32 leaves.
const MaxProofLength = 32

// AllowlistLeafPrefix is the domain separator of allowlist leaves: "<codename>-allowlist:".
var AllowlistLeafPrefix = params.CodeName + "-allowlist:"

// Hash is a leaf, node or root of an allowlist tree.
type Hash = [HashLength]byte

// AllowlistLeaf returns sha256(AllowlistLeafPrefix + address) for a bech32 address string.
func AllowlistLeaf(address string) Hash {
	return sha256.Sum256([]byte(AllowlistLeafPrefix + address))
}

// HashPair returns sha256(min(a,b) || max(a,b)).
func HashPair(a, b Hash) Hash {
	if bytes.Compare(a[:], b[:]) > 0 {
		a, b = b, a
	}
	var buf [2 * HashLength]byte
	copy(buf[:HashLength], a[:])
	copy(buf[HashLength:], b[:])
	return sha256.Sum256(buf[:])
}

// VerifyProof reports whether proof links leaf to root. It is a pure function shared by the
// chain (MsgMint), the CLI and the vector test.
func VerifyProof(root, leaf Hash, proof []Hash) bool {
	h := leaf
	for _, p := range proof {
		h = HashPair(h, p)
	}
	return h == root
}

// ProofFromBytes converts the proof of a MsgMint, checking the element sizes and the length.
func ProofFromBytes(proof [][]byte) ([]Hash, error) {
	if len(proof) > MaxProofLength {
		return nil, ErrNotAllowlisted.Wrapf("proof has %d elements, max %d", len(proof), MaxProofLength)
	}
	out := make([]Hash, len(proof))
	for i, p := range proof {
		if len(p) != HashLength {
			return nil, ErrNotAllowlisted.Wrapf("proof[%d] has %d bytes, want %d", i, len(p), HashLength)
		}
		copy(out[i][:], p)
	}
	return out, nil
}

// MerkleTree is an allowlist tree. Build it with NewMerkleTree or NewAllowlistTree.
type MerkleTree struct {
	// levels[0] are the sorted unique leaves, the last level holds the root.
	levels [][]Hash
}

// NewMerkleTree builds a tree over leaves (sorted and deduplicated first).
func NewMerkleTree(leaves []Hash) (*MerkleTree, error) {
	if len(leaves) == 0 {
		return nil, errors.New("merkle tree needs at least one leaf")
	}
	level := slices.Clone(leaves)
	slices.SortFunc(level, func(a, b Hash) int { return bytes.Compare(a[:], b[:]) })
	level = slices.Compact(level)

	t := &MerkleTree{levels: [][]Hash{level}}
	for len(level) > 1 {
		next := make([]Hash, 0, (len(level)+1)/2)
		for i := 0; i < len(level); i += 2 {
			if i+1 < len(level) {
				next = append(next, HashPair(level[i], level[i+1]))
			} else {
				next = append(next, level[i]) // odd node: promoted unchanged
			}
		}
		t.levels = append(t.levels, next)
		level = next
	}
	return t, nil
}

// NewAllowlistTree builds the tree of a list of bech32 addresses.
func NewAllowlistTree(addresses []string) (*MerkleTree, error) {
	leaves := make([]Hash, len(addresses))
	for i, a := range addresses {
		leaves[i] = AllowlistLeaf(a)
	}
	return NewMerkleTree(leaves)
}

// Root returns the root of the tree.
func (t *MerkleTree) Root() Hash {
	return t.levels[len(t.levels)-1][0]
}

// Proof returns the sibling path of leaf, or false when leaf is not in the tree.
func (t *MerkleTree) Proof(leaf Hash) ([]Hash, bool) {
	idx, found := slices.BinarySearchFunc(t.levels[0], leaf, func(a, b Hash) int { return bytes.Compare(a[:], b[:]) })
	if !found {
		return nil, false
	}
	proof := []Hash{}
	for _, level := range t.levels[:len(t.levels)-1] {
		if sib := idx ^ 1; sib < len(level) {
			proof = append(proof, level[sib])
		}
		idx /= 2
	}
	return proof, true
}
