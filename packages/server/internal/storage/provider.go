package storage

import (
	"bytes"
	"context"
	"io"
	"math"
	"net"
	"net/http"
	"regexp"
	"strings"
	"time"

	"github.com/aws/aws-sdk-go-v2/aws"
	"github.com/aws/aws-sdk-go-v2/credentials"
	"github.com/aws/aws-sdk-go-v2/service/s3"
	"github.com/aws/smithy-go/logging"
)

var (
	bucketName = regexp.MustCompile(`^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$`)
	bucketIP   = regexp.MustCompile(`^[0-9]+(\.[0-9]+){3}$`)
	s3Region   = regexp.MustCompile(`^[a-z]{2}(-[a-z]+){1,3}-[1-9][0-9]?$`)
	r2Endpoint = regexp.MustCompile(`^https://[0-9a-fA-F]{32}(\.eu|\.fedramp)?\.r2\.cloudflarestorage\.com/?$`)
	accessID   = regexp.MustCompile(`^[A-Za-z0-9_-]{1,128}$`)
	printable  = regexp.MustCompile(`^[!-~]+$`)
)

// Normalize accepts ordinary buckets on official regional S3 or account R2 endpoints only.
func Normalize(loc Location) (Location, error) {
	if !bucketName.MatchString(loc.Bucket) || strings.Contains(loc.Bucket, "..") || bucketIP.MatchString(loc.Bucket) {
		return Location{}, ErrInvalid
	}
	// Exclude reserved aliases and special bucket types with different SDK routing.
	for _, prefix := range []string{"xn--", "sthree-", "amzn-s3-demo-"} {
		if strings.HasPrefix(loc.Bucket, prefix) {
			return Location{}, ErrInvalid
		}
	}
	for _, suffix := range []string{"-s3alias", "--ol-s3", ".mrap", "--x-s3", "--xa-s3", "--op-s3", "--table-s3"} {
		if strings.HasSuffix(loc.Bucket, suffix) {
			return Location{}, ErrInvalid
		}
	}
	switch loc.Provider {
	case "s3":
		if len(loc.Region) > 63 || !s3Region.MatchString(loc.Region) {
			return Location{}, ErrInvalid
		}
		resolved, err := s3.NewDefaultEndpointResolverV2().ResolveEndpoint(context.Background(), s3.EndpointParameters{
			Region: &loc.Region,
		})
		if err != nil || resolved.URI.Scheme != "https" || resolved.URI.Host == "" {
			return Location{}, ErrInvalid
		}
		endpoint := resolved.URI.String()
		if loc.Endpoint != "" && loc.Endpoint != endpoint {
			return Location{}, ErrInvalid
		}
		loc.Endpoint = endpoint
	case "r2":
		if strings.Contains(loc.Bucket, ".") || (loc.Region != "" && loc.Region != "auto") || !r2Endpoint.MatchString(loc.Endpoint) {
			return Location{}, ErrInvalid
		}
		loc.Region = "auto"
		loc.Endpoint = strings.ToLower(strings.TrimSuffix(loc.Endpoint, "/"))
	default:
		return Location{}, ErrInvalid
	}
	return loc, nil
}

const providerTimeout = 5 * time.Second

// Share connections across clients without picking up proxy settings from the environment.
var providerTransport = &http.Transport{
	DialContext:         (&net.Dialer{Timeout: providerTimeout}).DialContext,
	TLSHandshakeTimeout: providerTimeout,
	ForceAttemptHTTP2:   true,
	DisableCompression:  true,
	IdleConnTimeout:     90 * time.Second,
	MaxIdleConns:        100,
}

type endpointClient struct {
	host   string
	client http.Client
}

func (c *endpointClient) Do(r *http.Request) (*http.Response, error) {
	// SDK endpoint rules can rewrite BaseEndpoint for special S3 resources.
	if r.URL.Scheme != "https" || r.URL.Host != c.host || r.URL.User != nil || (r.Host != "" && r.Host != c.host) {
		return nil, ErrUnavailable
	}
	resp, err := c.client.Do(r)
	if err != nil {
		return nil, ErrUnavailable
	}
	// Do not let the SDK buffer and parse arbitrary provider error bodies.
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		resp.Body.Close()
		return nil, ErrUnavailable
	}
	return resp, nil
}

type providerClient struct {
	bucket string
	sdk    *s3.Client
}

// NewClient uses only the supplied account credentials, never the AWS configuration chain.
func NewClient(loc Location, creds Credentials) (Client, error) {
	return newClient(loc, creds, providerTransport)
}

func newClient(loc Location, creds Credentials, transport http.RoundTripper) (Client, error) {
	loc, err := Normalize(loc)
	if err != nil {
		return nil, err
	}
	if !accessID.MatchString(creds.AccessKeyID) || len(creds.SecretAccessKey) > 256 || !printable.MatchString(creds.SecretAccessKey) ||
		len(creds.SessionToken) > 8192 || (creds.SessionToken != "" && !printable.MatchString(creds.SessionToken)) {
		return nil, ErrInvalid
	}
	sdk := s3.New(s3.Options{
		Region:       loc.Region,
		BaseEndpoint: aws.String(loc.Endpoint),
		UsePathStyle: true,
		Credentials:  credentials.NewStaticCredentialsProvider(creds.AccessKeyID, creds.SecretAccessKey, creds.SessionToken),
		Logger:       logging.Nop{},
		Retryer:      aws.NopRetryer{},
		HTTPClient: &endpointClient{
			host: strings.TrimPrefix(loc.Endpoint, "https://"),
			client: http.Client{
				Transport: transport,
				Timeout:   providerTimeout,
				CheckRedirect: func(*http.Request, []*http.Request) error {
					return http.ErrUseLastResponse
				},
			},
		},
		// R2 does not support all optional S3 checksums and trailers.
		RequestChecksumCalculation: aws.RequestChecksumCalculationWhenRequired,
		ResponseChecksumValidation: aws.ResponseChecksumValidationWhenRequired,
	})
	return &providerClient{bucket: loc.Bucket, sdk: sdk}, nil
}

func (c *providerClient) Put(ctx context.Context, key string, data []byte) error {
	_, err := c.sdk.PutObject(ctx, &s3.PutObjectInput{
		Bucket: &c.bucket,
		Key:    &key,
		Body:   bytes.NewReader(data),
	})
	if err != nil {
		return ErrUnavailable
	}
	return nil
}

func (c *providerClient) Get(ctx context.Context, key string, size int64) ([]byte, error) {
	if size < 0 || size == math.MaxInt64 {
		return nil, ErrUnavailable
	}
	out, err := c.sdk.GetObject(ctx, &s3.GetObjectInput{Bucket: &c.bucket, Key: &key})
	if err != nil {
		return nil, ErrUnavailable
	}
	defer out.Body.Close()
	if out.ContentLength != nil && *out.ContentLength != size {
		return nil, ErrUnavailable
	}
	data, err := io.ReadAll(io.LimitReader(out.Body, size+1))
	if err != nil || int64(len(data)) != size {
		return nil, ErrUnavailable
	}
	return data, nil
}

func (c *providerClient) Delete(ctx context.Context, key string) error {
	_, err := c.sdk.DeleteObject(ctx, &s3.DeleteObjectInput{Bucket: &c.bucket, Key: &key})
	if err != nil {
		return ErrUnavailable
	}
	return nil
}
