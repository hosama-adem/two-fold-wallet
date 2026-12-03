package admin

import (
	"crypto/aes"
	"crypto/cipher"
	"crypto/rand"
	"crypto/sha256"
	"fmt"
	"io"
)

// secretBox seals TOTP secrets at rest with AES-256-GCM. A database dump
// alone does not yield anyone's second factor.
type secretBox struct {
	gcm cipher.AEAD
}

// totpAAD binds a sealed secret to its staff row, so a ciphertext copied onto
// another row does not open.
func totpAAD(staffID []byte) []byte {
	return append([]byte("twofold-staff-totp/v1:"), staffID...)
}

// newSecretBox derives the AES key from keyMaterial with a fixed label, so the
// staff signing key and the TOTP key are never the same bytes.
func newSecretBox(keyMaterial string) (*secretBox, error) {
	if keyMaterial == "" {
		return nil, fmt.Errorf("admin: TOTP encryption key is empty")
	}
	key := sha256.Sum256([]byte("twofold-staff-totp-key/v1\x00" + keyMaterial))
	block, err := aes.NewCipher(key[:])
	if err != nil {
		return nil, fmt.Errorf("admin: aes: %w", err)
	}
	gcm, err := cipher.NewGCM(block)
	if err != nil {
		return nil, fmt.Errorf("admin: gcm: %w", err)
	}
	return &secretBox{gcm: gcm}, nil
}

func (b *secretBox) seal(plain, aad []byte) (ciphertext, nonce []byte, err error) {
	nonce = make([]byte, b.gcm.NonceSize())
	if _, err := io.ReadFull(rand.Reader, nonce); err != nil {
		return nil, nil, fmt.Errorf("admin: nonce: %w", err)
	}
	return b.gcm.Seal(nil, nonce, plain, aad), nonce, nil
}

func (b *secretBox) open(ciphertext, nonce, aad []byte) ([]byte, error) {
	plain, err := b.gcm.Open(nil, nonce, ciphertext, aad)
	if err != nil {
		return nil, fmt.Errorf("admin: open TOTP secret: %w", err)
	}
	return plain, nil
}
