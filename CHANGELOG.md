# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.0.0/), and this project adheres
to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

> [!NOTE]
> Published as `@grafctory/http` from version 0.6.1; earlier versions were published as `@metreeca/http`.

## [Unreleased](https://github.com/grafctory/http/compare/v0.10.0...HEAD)

### Changed

- Every package declares npm 11.5.1 or later in `engines`, next to Node.js 22.22.0, matching the npm release the
  packages are built and published with

## [0.10.0](https://github.com/grafctory/http/compare/v0.9.0...v0.10.0) - 2026-12-17

### Changed

- **Breaking**: Upgrade `@grafctory/core` to `^0.16.0`; projects using Core alongside this package raise their own
  `@grafctory/core` dependency to `^0.16.0` as well, so that both packages share a single copy of Core

## [0.9.0](https://github.com/grafctory/http/compare/v0.8.0...v0.9.0) - 2026-12-04

### Changed

- **Breaking**: Upgrade `@grafctory/core` to `^0.15.0`; projects using Core alongside this package raise their own
  `@grafctory/core` dependency to `^0.15.0` as well, so that both packages share a single copy of Core

## [0.8.0](https://github.com/grafctory/http/compare/v0.7.0...v0.8.0) - 2026-12-03

### Added

- `@grafctory/http/resolve` answers every failed exchange with a response rather than a rejection, except a caller
  abort. A transport failure is answered as an RFC 9209 intermediary would answer it. A `Problem` stating the status
  of an origin response is restated under that status. Every synthetic response describes the failure in an
  `application/problem+json` body whose `instance` names the target URL.

### Changed

- **Breaking**: `@grafctory/http/success` is renamed `@grafctory/http/reject`, and `success()` is renamed `reject()`.
  To migrate, update the import path and the call.
- **Breaking**: `@grafctory/http/monitor` no longer answers failed exchanges with synthetic responses. It logs them and
  relays them as they stand, and it passes a malformed URL to the layers below. To migrate, declare `resolve()` after
  `monitor()`, right above the transport.
- **Breaking**: `reject()` relays every rejection from the layers below unchanged, rather than turning any `Error`
  into a `NetworkError` problem. A bug or a caller abort is thus never mistaken for a network failure. To keep
  transport failures rejected as problems, declare `resolve()` below `reject()`.
- `reject()` raises an `application/problem+json` body as the problem itself when the body states one, rather than
  carrying it as `report`.
- `monitor()` adds the `Proxy-Status` error type of an unsuccessful response to the entry it logs, and logs a failure
  thrown outright by the layers below.
- The synthetic responses `@grafctory/http/timeout` answers with describe the timeout in an `application/problem+json`
  body.

### Removed

- **Breaking**: `isRejection()` is removed, along with the mark `reject()` sealed on the problems it raised. To tell
  refused requests apart from other failures, use `resolve()` in place of `reject()` and inspect non-ok responses. A
  non-ok response whose `Proxy-Status` states no error comes from the origin server.

## [0.7.0](https://github.com/grafctory/http/compare/v0.6.2...v0.7.0) - 2026-12-02

### Added

- `isRejection()` in `@grafctory/http/success` recognises the problems `success()` raises for unsuccessful responses.
  A consumer can drop the requests the origin turned down and still propagate every other failure.

### Changed

- **Breaking**: `@grafctory/http/monitor` answers an exchange that fails without a response as an RFC 9209
  intermediary would, rather than with a network error. The response states the target URL as its `url` and the
  reason as its `statusText`. Its `Proxy-Status` field names the error type. Its status is the one RFC 9209 recommends
  for that type, such as `502` for a refused connection, `504` for a timeout and `400` for a malformed URL. An exchange
  the caller aborted is relayed as an `AbortError` rejection, as the platform `fetch` does. To migrate, replace checks
  for `status === NetworkError` with checks on the status range or on the `Proxy-Status` error type. This applies to
  the responses themselves and to the `Problem` that `@grafctory/http/success` raises for them. Handle aborted
  exchanges in a `catch` on the call, since they no longer arrive as a response whose `ok` is `false`.
- `@grafctory/http/throttle` decides whether to retry a response stating a `Proxy-Status` error by its error type
  rather than its status. It relays permanent failures, such as unknown DNS names and certificate errors, without
  retrying them. Declared before `@grafctory/http/monitor`, it retries transient transport failures.
- `@grafctory/http/timeout` answers an exchange it gave up on with a `504` response stating the target URL. The
  response carries a `Proxy-Status` field with the `http_response_timeout` error type.

## [0.6.2](https://github.com/grafctory/http/compare/v0.6.1...v0.6.2) - 2026-11-26

### Changed

- README introduces the package as part of the Grafctory framework, and bug reports by email go to `info@grafctory.dev`

## [0.6.1](https://github.com/grafctory/http/compare/v0.6.0...v0.6.1) - 2026-11-24

### Changed

- Maintenance release with no change to the published API or behaviour

## [0.6.0](https://github.com/grafctory/http/compare/v0.5.0...v0.6.0) - 2026-11-17

### Added

- `@metreeca/http/cache` `force` option, caching the targets it selects whatever caching directives the origin server
  states, so that a source forbidding caching on every response is reused under the freshness `ttl` assumes
- `NetworkError` constant naming the status `0` the Fetch Standard assigns to network errors, carried by the problems
  `@metreeca/http/success` raises and by the responses `@metreeca/http/monitor` answers failed exchanges with
- `getMedia()` request accessor identifying the media type of a target by its file extension, with caller-supplied
  types taking precedence and the wildcard media range standing in for an unknown one, ready for an `Accept` header

### Changed

- **Breaking**: Upgrade `@metreeca/core` to `^0.14.0`; projects using Core alongside this package raise their own
  `@metreeca/core` dependency to `^0.14.0` as well, so that both packages share a single copy of Core
- **Breaking**: `@metreeca/http/cache` `skip` option renamed to `avoid`, pairing it with `force` as the policy keeping
  selected targets out of the cache whatever the origin allows; migrate `cache({ skip })` to `cache({ avoid })`
- **Breaking**: `@metreeca/http/monitor` answers an exchange failing without a response with a network error
  `Response` rather than rejecting, and warns naming the resource and the reason for the failure, such as
  `fetch failed (ETIMEDOUT)`; callers handle transport and server failures alike through a response whose `ok` is
  `false`, so move failure handling from a `catch` on the call to a check on `response.ok`

## [0.5.0](https://github.com/grafctory/http/compare/v0.4.1...v0.5.0) - 2026-10-19

### Changed

- Upgrade `@metreeca/core` to `^0.13.0`

## [0.4.1](https://github.com/grafctory/http/compare/v0.4.0...v0.4.1) - 2026-10-14

### Changed

- Upgrade `@metreeca/core` to `^0.12.1`
- Published exports declare the `@metreeca/source` condition, resolving each entry point to its TypeScript source in
  checkouts linked for local development, while registry consumers keep resolving to the compiled `dist` modules

## [0.4.0](https://github.com/grafctory/http/compare/v0.3.0...v0.4.0) - 2026-10-01

### Added

- Named constants for the HTTP methods defined by RFC 9110 § 9 and for `PATCH` from RFC 5789, so that request handling
  reads as intent rather than as bare string literals

### Changed

- Raise the minimum supported `@metreeca/core` version to `0.12.0`

## [0.3.0](https://github.com/grafctory/http/compare/v0.2.0...v0.3.0) - 2026-09-24

### Added

- `@metreeca/http/xsrf` protection middleware, echoing the token stated by the `XSRF-TOKEN` cookie in an
  `X-XSRF-TOKEN` header field on unsafe same-origin exchanges stating none of their own, as the convention Angular
  established prescribes
- `@metreeca/http/mock` transport middleware, answering every exchange with a response computed locally after an
  optional simulated latency, so that demos and interactive wireframes run on a realistic client without a backend;
  responses default to an empty JSON object and exchanges aborted before being answered are rejected with the abort
  reason, as the standard `fetch` function does
- `@metreeca/http/monitor` states the busy status of the client to an optional `logger.busy` member, `true` as the
  first exchange is relayed and `false` as the last one in flight is answered or fails, so that a waiting indicator is
  driven without the call sites keeping count; requests stating a malformed URL are answered without being sent and
  leave the busy status untouched
- `@metreeca/http/success` exposes `isProblem` and `toProblem`, recognising a value as problem details and normalising
  an arbitrary failure value into them, so that whatever a failed exchange surfaces is handled in a single shape: an
  `Error` contributes its name as `title` and its message as `detail`, any other JSON value is carried as `report` and
  anything else is rendered as `detail`, all under `status` 0

### Changed

- `@metreeca/http/monitor` takes a logger whose members are all optional, so that a logger takes on only the concerns
  it is interested in and whatever it doesn't state is not reported
- Realign to the renamed `@metreeca/core` values module, raising the minimum supported version to
  `0.11.0`: `immutable` is imported from `@metreeca/core/values` in place of `@metreeca/core/structures`

## [0.2.0](https://github.com/grafctory/http/compare/v0.1.1...v0.2.0) - 2026-09-09

### Changed

- **BREAKING**: the `@metreeca/http/cache` `ttl` option states a single freshness budget rather than a cap alone,
  supplying the freshness to assume where a response states none, as permitted by RFC 9111 § 4.2.2, so that a response
  carrying no expiration is reused instead of revalidated on every exchange; freshness is assumed only for the status
  codes RFC 9110 § 15.1 defines as heuristically cacheable and only where no `Cache-Control` `no-cache`, `max-age`,
  `must-revalidate` or `proxy-revalidate` directive and no `Expires` header field is stated, so a stated expiration
  keeps winning, however short it is
- **BREAKING**: `@metreeca/http/cache` assumes as the freshness of a response stating no expiration a tenth of the
  interval its `Last-Modified` reports its content as having gone unchanged, as RFC 9111 § 4.2.2 encourages, so that a
  resource edited a minute ago is revalidated sooner than one untouched for a year rather than both being reused for
  the same span; the assumed share is capped by `ttl`, which supplies the freshness where no usable `Last-Modified` is
  reported, and a stated expiration keeps winning over both
- **BREAKING**: the `@metreeca/http/cache` `Entry` interface carries the URL a stored response was retrieved from and
  the reason phrase it stated, so a custom `Store` holding entries as structured values rather than as opaque bytes is
  to keep the two new fields
- `@metreeca/http/cache` replays a stored response under the URL, status and reason phrase it was retrieved with,
  clones included, so that a client resolving a relative reference against a replayed response resolves it against the
  same base a freshly retrieved one states; the `Age` header field stays the one departure from the original exchange

## [0.1.1](https://github.com/grafctory/http/releases/tag/v0.1.1) - 2026-08-28

### Added

- `@metreeca/http/cache` RFC 9111 response caching middleware, replaying and revalidating stored responses under the
  freshness the origin server states, invalidating on unsafe exchanges, capping reuse with a `ttl` option, keeping
  selected targets out with a `skip` option and holding entries in memory, in a custom `Store` or in a `Bucket`
- `@metreeca/http/protocol` custom protocol handler middleware, serving a URI scheme the platform doesn't resolve
  through a handler supplied by the consumer and relaying every other exchange downstream, so that local and remote
  content is addressed uniformly by URI through a single client
- `@metreeca/http/monitor` exchange reporting middleware, relaying exchanges untouched
- `@metreeca/http` request accessors reporting the method, target and header fields an exchange states, whatever the
  form it is stated in
- `@metreeca/http` header field parsing helpers reporting integers, instants, durations, quoted strings, lists,
  parameters and parameterised items, with malformed input reported as missing rather than as an error

### Changed

- `@metreeca/http/throttle` reads the `Retry-After` header field through the shared parsing helpers, ignoring a delay
  already elapsed

### Fixed

- the declared `@metreeca/core` floor is raised to `0.9.22`, the version first providing the glob matcher
  `@metreeca/http/cache` relies on to compile its `skip` patterns

## [0.1.0](https://github.com/grafctory/http/releases/tag/v0.1.0) - 2026-08-26

Initial release, migrated from `@metreeca/core/fetch` and `@metreeca/core/http`, which have since been removed from
`@metreeca/core`.

- `@metreeca/http` composable fetch middleware, exposing the `Fetch` and `Middleware` types, the `createFetch`
  assembler and the RFC 9110 HTTP status code constants
- `@metreeca/http/basic` and `@metreeca/http/bearer` authentication middlewares
- `@metreeca/http/headers` default header field injection middleware
- `@metreeca/http/success` middleware admitting only 2xx responses, exposing the `Problem` type and reporting failures
  as RFC 9457 problem details
- `@metreeca/http/throttle` adaptive pacing and retry middleware
- `@metreeca/http/timeout` response timeout middleware
- `@metreeca/http/transport` middleware routing exchanges through a given fetch implementation
