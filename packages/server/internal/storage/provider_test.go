package storage

import (
	"errors"
	"io"
	"math"
	"net/http"
	"slices"
	"strings"
	"testing"
	"testing/iotest"
	"time"

	"github.com/google/uuid"
)

const r2Account = "0123456789abcdef0123456789abcdef"

func TestProviderNormalize(t *testing.T) {
	id := uuid.New()
	for region, endpoint := range map[string]string{
		"us-gov-west-1":  "https://s3.us-gov-west-1.amazonaws.com",
		"cn-north-1":     "https://s3.cn-north-1.amazonaws.com.cn",
		"cn-northwest-1": "https://s3.cn-northwest-1.amazonaws.com.cn",
	} {
		s3 := Location{ID: id, Provider: "s3", Bucket: "private.docs", Region: region}
		want := s3
		want.Endpoint = endpoint
		for _, loc := range []Location{s3, want} {
			if got, err := Normalize(loc); err != nil || got != want {
				t.Errorf("Normalize(%+v) = %+v, %v", loc, got, err)
			}
		}
	}
	for _, jurisdiction := range []string{"", ".eu", ".fedramp"} {
		endpoint := "https://" + r2Account + jurisdiction + ".r2.cloudflarestorage.com"
		r2 := Location{ID: id, Provider: "r2", Bucket: "private-docs", Endpoint: strings.Replace(endpoint, r2Account, strings.ToUpper(r2Account), 1) + "/"}
		want := Location{ID: id, Provider: "r2", Bucket: "private-docs", Region: "auto", Endpoint: endpoint}
		for _, loc := range []Location{r2, want} {
			if got, err := Normalize(loc); err != nil || got != want {
				t.Errorf("Normalize(%+v) = %+v, %v", loc, got, err)
			}
		}
	}
}

func TestProviderRejectsUnsafeLocations(t *testing.T) {
	reject := func(loc Location) {
		t.Helper()
		if got, err := Normalize(loc); err != ErrInvalid || got != (Location{}) {
			t.Errorf("Normalize(%+v) = %+v, %v", loc, got, err)
		}
		if c, err := NewClient(loc, Credentials{AccessKeyID: "id", SecretAccessKey: "secret"}); err != ErrInvalid || c != nil {
			t.Errorf("NewClient(%+v) returned %v", loc, err)
		}
	}
	reject(Location{Provider: "other", Bucket: "private", Region: "us-east-1"})
	for _, bucket := range []string{
		"", "ab", strings.Repeat("a", 64), "ABC", "bad_name", "-bad", "bad.", "bad..name", "127.0.0.1",
		"../other", "user@host", "arn:aws:s3:::bucket", "xn--alias", "a--x-s3", "a--xa-s3", "a--op-s3", "b-s3alias", "a.mrap",
	} {
		reject(Location{Provider: "s3", Bucket: bucket, Region: "us-east-1"})
	}
	for _, region := range []string{"", "auto", "us-east", "US-east-1", "us-east-1.invalid", "us-east-1@localhost", "us-east-1/", "us-east-1:80", "us-" + strings.Repeat("a", 64) + "-1"} {
		reject(Location{Provider: "s3", Bucket: "private", Region: region})
	}
	for _, endpoint := range []string{"https://s3.us-west-2.amazonaws.com", "https://s3.us-east-1.amazonaws.com/", "https://localhost", "http://s3.us-east-1.amazonaws.com"} {
		reject(Location{Provider: "s3", Bucket: "private", Region: "us-east-1", Endpoint: endpoint})
	}
	reject(Location{Provider: "s3", Bucket: "private", Region: "cn-north-1", Endpoint: "https://s3.cn-north-1.amazonaws.com"})
	const host = r2Account + ".r2.cloudflarestorage.com"
	reject(Location{Provider: "r2", Bucket: "private", Region: "us-east-1", Endpoint: "https://" + host})
	reject(Location{Provider: "r2", Bucket: "private.docs", Endpoint: "https://" + host})
	for _, endpoint := range []string{
		"", "http://" + host, "https://user:password@" + host, "https://" + host + "@localhost",
		"https://" + host + ".invalid", "https://" + host + ":443", "https://" + host + "//",
		"https://" + host + "/path", "https://" + host + "?key=secret", "https://" + host + "#fragment",
		"https://" + host[1:], "https://x" + host[1:], "https://" + r2Account + ".us.r2.cloudflarestorage.com",
	} {
		reject(Location{Provider: "r2", Bucket: "private", Endpoint: endpoint})
	}
}

func TestProviderCredentials(t *testing.T) {
	loc := Location{Provider: "s3", Bucket: "private", Region: "eu-west-1"}
	for _, creds := range []Credentials{
		{AccessKeyID: "key"}, {SecretAccessKey: "secret"},
		{AccessKeyID: "a/b", SecretAccessKey: "secret"},
		{AccessKeyID: strings.Repeat("a", 129), SecretAccessKey: "secret"},
		{AccessKeyID: "key", SecretAccessKey: " "},
		{AccessKeyID: "key", SecretAccessKey: strings.Repeat("b", 257)},
		{AccessKeyID: "key", SecretAccessKey: "secret", SessionToken: "token\r\nheader"},
		{AccessKeyID: "key", SecretAccessKey: "secret", SessionToken: strings.Repeat("c", 8193)},
	} {
		if c, err := NewClient(loc, creds); c != nil || err != ErrInvalid {
			t.Errorf("invalid credentials returned %v", err)
		}
	}
	if _, err := NewClient(loc, Credentials{AccessKeyID: "key", SecretAccessKey: "a+/="}); err != nil {
		t.Fatal(err)
	}
}

type providerRoundTrip func(*http.Request) (*http.Response, error)

func (f providerRoundTrip) RoundTrip(r *http.Request) (*http.Response, error) { return f(r) }

func providerResponse(status int, body string) *http.Response {
	return &http.Response{StatusCode: status, Header: make(http.Header), Body: io.NopCloser(strings.NewReader(body)), ContentLength: -1}
}

func TestProviderRejectsRewrittenEndpoint(t *testing.T) {
	c := endpointClient{host: "s3.us-east-1.amazonaws.com"}
	c.client.Transport = providerRoundTrip(func(*http.Request) (*http.Response, error) {
		t.Fatal("unexpected destination reached transport")
		return nil, nil
	})
	for _, target := range []string{
		"https://bucket.s3.us-east-1.amazonaws.com", "http://s3.us-east-1.amazonaws.com",
		"https://user@s3.us-east-1.amazonaws.com", "https://s3.us-east-1.amazonaws.com",
	} {
		r, err := http.NewRequestWithContext(t.Context(), http.MethodGet, target, nil)
		if err != nil {
			t.Fatal(err)
		}
		if target == "https://s3.us-east-1.amazonaws.com" {
			r.Host = "other.invalid"
		}
		if _, err := c.Do(r); err != ErrUnavailable {
			t.Errorf("unexpected destination: %v", err)
		}
	}
}

func TestProviderSDKRequests(t *testing.T) {
	t.Setenv("AWS_ENDPOINT_URL_S3", "https://ignored.invalid")
	t.Setenv("AWS_REGION", "ignored")
	for _, tc := range []struct {
		loc                 Location
		host, region, token string
	}{
		{Location{Provider: "s3", Bucket: "private.docs", Region: "us-east-1"}, "s3.us-east-1.amazonaws.com", "us-east-1", "temporary+/="},
		{Location{Provider: "s3", Bucket: "private.docs", Region: "cn-north-1"}, "s3.cn-north-1.amazonaws.com.cn", "cn-north-1", ""},
		{Location{Provider: "r2", Bucket: "private-docs", Endpoint: "https://" + r2Account + ".eu.r2.cloudflarestorage.com/"}, r2Account + ".eu.r2.cloudflarestorage.com", "auto", ""},
	} {
		t.Run(tc.loc.Provider+"/"+tc.region, func(t *testing.T) {
			const key = "objects/abc"
			var methods []string
			creds := Credentials{AccessKeyID: "example-key", SecretAccessKey: "example-secret", SessionToken: tc.token}
			c, err := newClient(tc.loc, creds, providerRoundTrip(func(r *http.Request) (*http.Response, error) {
				methods = append(methods, r.Method)
				if deadline, ok := r.Context().Deadline(); !ok || time.Until(deadline) > 5*time.Second {
					t.Error("missing provider timeout")
				}
				if r.URL.Scheme != "https" || r.URL.Host != tc.host || r.URL.User != nil || r.URL.Path != "/"+tc.loc.Bucket+"/"+key || strings.Contains(r.URL.RawQuery, "example") {
					t.Error("unexpected request URL")
				}
				auth := r.Header.Get("Authorization")
				if !strings.HasPrefix(auth, "AWS4-HMAC-SHA256 Credential=example-key/") || !strings.Contains(auth, "/"+tc.region+"/s3/aws4_request") || r.Header.Get("X-Amz-Security-Token") != tc.token {
					t.Error("unexpected SigV4 credentials, token or region")
				}
				for name := range r.Header {
					if strings.EqualFold(name, "X-Amz-Acl") || strings.Contains(strings.ToLower(name), "checksum") {
						t.Errorf("unexpected header %s", name)
					}
				}
				switch r.Method {
				case http.MethodPut:
					defer r.Body.Close()
					body, err := io.ReadAll(r.Body)
					if err != nil || string(body) != "data" || r.ContentLength != 4 {
						t.Error("wrong upload body")
					}
					return providerResponse(200, ""), nil
				case http.MethodGet:
					return providerResponse(200, "data"), nil
				default:
					return providerResponse(204, ""), nil
				}
			}))
			if err != nil {
				t.Fatal(err)
			}
			if err = c.Put(t.Context(), key, []byte("data")); err != nil {
				t.Fatal(err)
			}
			if got, err := c.Get(t.Context(), key, 4); err != nil || string(got) != "data" {
				t.Fatalf("Get returned %q, %v", got, err)
			}
			if err = c.Delete(t.Context(), key); err != nil {
				t.Fatal(err)
			}
			if !slices.Equal(methods, []string{"PUT", "GET", "DELETE"}) {
				t.Errorf("unexpected requests: %v", methods)
			}
		})
	}
}

func fakeProvider(t *testing.T, rt providerRoundTrip) Client {
	t.Helper()
	c, err := newClient(Location{Provider: "s3", Region: "us-east-1", Bucket: "private"}, Credentials{AccessKeyID: "key", SecretAccessKey: "secret"}, rt)
	if err != nil {
		t.Fatal(err)
	}
	return c
}

func TestProviderNoRedirectsRetriesOrRawErrors(t *testing.T) {
	for _, status := range []int{0, http.StatusTemporaryRedirect, http.StatusForbidden, http.StatusServiceUnavailable} {
		calls := 0
		c := fakeProvider(t, func(r *http.Request) (*http.Response, error) {
			calls++
			if r.Body != nil {
				r.Body.Close()
			}
			if status == 0 {
				return nil, errors.New("private transport details")
			}
			resp := providerResponse(status, "<Error><Code>AccessDenied</Code><Message>private details</Message></Error>")
			resp.Header.Set("Location", "https://ignored.invalid/")
			return resp, nil
		})
		if err := c.Put(t.Context(), "key", []byte("data")); err != ErrUnavailable {
			t.Errorf("status %d: Put returned %v", status, err)
		}
		if data, err := c.Get(t.Context(), "key", 4); err != ErrUnavailable || data != nil {
			t.Errorf("status %d: Get returned %q, %v", status, data, err)
		}
		if err := c.Delete(t.Context(), "key"); err != ErrUnavailable {
			t.Errorf("status %d: Delete returned %v", status, err)
		}
		if calls != 3 {
			t.Errorf("status %d: %d requests, want 3", status, calls)
		}
	}
}

func TestProviderGetBounds(t *testing.T) {
	for _, size := range []int64{-1, math.MaxInt64} {
		c := fakeProvider(t, func(*http.Request) (*http.Response, error) {
			t.Fatal("invalid size reached transport")
			return nil, nil
		})
		if data, err := c.Get(t.Context(), "key", size); err != ErrUnavailable || data != nil {
			t.Errorf("size %d: Get returned %q, %v", size, data, err)
		}
	}
	for _, tc := range []struct {
		name, contentLength string
		reader              io.Reader
	}{
		{"short", "", strings.NewReader("abc")},
		{"long", "", strings.NewReader(strings.Repeat("a", 1000))},
		{"wrong header", "50", strings.NewReader("abcd")},
		{"read failure", "4", io.MultiReader(strings.NewReader("abcd"), iotest.ErrReader(errors.New("private details")))},
	} {
		t.Run(tc.name, func(t *testing.T) {
			var read strings.Builder
			c := fakeProvider(t, func(*http.Request) (*http.Response, error) {
				resp := providerResponse(200, "")
				if tc.contentLength != "" {
					resp.Header.Set("Content-Length", tc.contentLength)
				}
				resp.Body = io.NopCloser(io.TeeReader(tc.reader, &read))
				return resp, nil
			})
			if data, err := c.Get(t.Context(), "key", 4); err != ErrUnavailable || data != nil || read.Len() > 5 {
				t.Errorf("Get returned %q, %v after reading %d bytes", data, err, read.Len())
			}
		})
	}
}
