// Package storage manages private object storage for share bodies.
package storage

import (
	"context"
	"errors"

	"github.com/google/uuid"
)

var (
	ErrUnavailable = errors.New("storage unavailable")
	ErrInvalid     = errors.New("invalid storage settings")
	ErrCheck       = errors.New("storage check failed")
)

type Location struct {
	ID       uuid.UUID `json:"id"`
	Provider string    `json:"provider"`
	Bucket   string    `json:"bucket"`
	Region   string    `json:"region"`
	Endpoint string    `json:"endpoint"`
}

type Settings struct {
	CloudEnabled bool       `json:"cloud_enabled"`
	ActiveID     *uuid.UUID `json:"active_id"`
	Locations    []Location `json:"locations"`
}

type Credentials struct {
	AccessKeyID     string `json:"access_key_id"`
	SecretAccessKey string `json:"secret_access_key"`
	SessionToken    string `json:"session_token,omitempty"`
}

type Input struct {
	Location
	Credentials
}

type Client interface {
	Put(ctx context.Context, key string, data []byte) error
	Get(ctx context.Context, key string, size int64) ([]byte, error)
	Delete(ctx context.Context, key string) error
}
