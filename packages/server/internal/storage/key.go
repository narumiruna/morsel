package storage

import (
	"crypto/aes"
	"crypto/cipher"
	"encoding/json"

	"github.com/google/uuid"
)

func (s *Store) cloudEnabled() bool {
	return s != nil && s.key != nil
}

func (s *Store) cipher() (cipher.AEAD, error) {
	if !s.cloudEnabled() {
		return nil, ErrUnavailable
	}
	block, err := aes.NewCipher(s.key[:])
	if err != nil {
		return nil, ErrUnavailable
	}
	return cipher.NewGCMWithRandomNonce(block)
}

// These immutable fields also form the database uniqueness constraint.
func binding(owner uuid.UUID, loc Location) []byte {
	data, _ := json.Marshal([]string{owner.String(), loc.Provider, loc.Bucket, loc.Region, loc.Endpoint})
	return data
}
