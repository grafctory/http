/*
 * Copyright © 2026 Metreeca srl
 *
 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at
 *
 *     http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */

/**
 * Uniform failure answering middleware.
 *
 * Answers every failed exchange of the wrapped {@link Fetch} implementation with a response. Callers then handle
 * transport failures and error responses alike, as responses whose `ok` is `false`.
 *
 * It is the converse of {@link reject!reject reject}, which turns unsuccessful responses into rejections.
 *
 * **Usage**
 *
 * ```typescript
 * import { createFetch } from "@grafctory/http";
 * import { resolve } from "@grafctory/http/resolve";
 *
 * const client = createFetch(resolve()); // resolves with a response, whatever went wrong
 *
 * const response = await client("https://api.example.com/data");
 *
 * if ( !response.ok ) { // response.url names the resource that failed
 * }
 * ```
 *
 * @module
 *
 * @see {@link https://www.rfc-editor.org/rfc/rfc9209 RFC 9209 - The Proxy-Status HTTP Response Header Field}
 * @see {@link https://www.rfc-editor.org/rfc/rfc9457 RFC 9457 - Problem Details for HTTP APIs}
 */

import { isError, isString } from "@grafctory/core";
import {
	createProblemResponse,
	createProxyResponse,
	getFailure,
	getFailureCode,
	getTarget,
	type ProxyError
} from "../index.core.js";
import type { Fetch, Middleware } from "../index.js";
import { isProblem } from "./reject.js";


/**
 * The lowest status a problem is restated under, as lower ones never mark an unsuccessful origin response.
 */
const OriginStatusFloor = 300;

/**
 * The highest status a problem is restated under, as a response admits no higher one.
 */
const OriginStatusCeiling = 599;


/**
 * The proxy error types failure codes are classified under, matched in order against the `code` a failure cause
 * states.
 *
 * Certificate codes are matched ahead of the TLS protocol ones, as Node states some of them with the same prefix.
 *
 * @see {@link https://www.rfc-editor.org/rfc/rfc9209#section-2.3 RFC 9209 § 2.3 - Proxy Error Types}
 * @see {@link https://nodejs.org/api/errors.html#common-system-errors Node.js - Common System Errors}
 */
const FailureCodes: ReadonlyArray<readonly [pattern: RegExp, error: ProxyError]> = [

	[/^ENOTFOUND$/, "dns_error"],
	[/^EAI_AGAIN$/, "dns_timeout"],

	[/^ECONNREFUSED$/, "connection_refused"],
	[/^(?:UND_ERR_CONNECT_TIMEOUT|ETIMEDOUT)$/, "connection_timeout"],
	[/^(?:ECONNRESET|UND_ERR_SOCKET|EPIPE)$/, "connection_terminated"],

	[/^(?:CERT_|UNABLE_TO_|ERR_TLS_CERT_ALTNAME_INVALID$)|SELF_SIGNED_/, "tls_certificate_error"],
	[/^ERR_(?:SSL|TLS)_/, "tls_protocol_error"]

];


////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////

/**
 * Creates a middleware answering failed exchanges with responses.
 *
 * Decorates a {@link Fetch} implementation with one that never rejects but for a caller abort, answering a request
 * that yields no response as an intermediary would on the origin's behalf:
 *
 * - **Exchange succeeds** with a response, whatever its `status`: the response is relayed unchanged
 * - **Request states a malformed URL** (only a raw string may): answered without being sent, with a `400` response
 *   stating the `http_request_error` proxy error
 * - **Exchange fails** with an {@link !Error Error}, as when the resource cannot be reached: answered with a response
 *   stating the proxy error type the failure is classified under, as tabled below
 * - **Exchange fails** with a {@link reject!Problem Problem} stating the status of an origin response, as
 *   {@link reject!reject reject} raises for an unsuccessful one: answered with a response restating it under that
 *   status, with no proxy error
 * - **Exchange fails** with any other value, including a problem stating no origin status: answered as an unavailable
 *   destination, stating the detail or the title of a problem, or else the value itself, as the reason
 * - **Exchange is aborted** by the caller: relayed as the rejection the caller asked for, as the platform `fetch` does
 *
 * Failures are answered whether the layers below reject or throw outright.
 *
 * A synthetic response states the target URL as its `url`, on clones too, and the reason the exchange failed as its
 * `statusText`. Its `application/problem+json` body describes the failure, with an `instance` naming the target URL.
 * A response answering a transport failure also states a `Proxy-Status` field, naming the client, the RFC 9209 error
 * type and the reason. It takes the status RFC 9209 recommends for that error type:
 *
 * | Failure                                  | Error type                | Status |
 * |------------------------------------------|---------------------------|--------|
 * | Malformed URL                            | `http_request_error`      | `400`  |
 * | DNS name not found                       | `dns_error`               | `502`  |
 * | DNS timeout                              | `dns_timeout`             | `504`  |
 * | Connection refused                       | `connection_refused`      | `502`  |
 * | Connection timeout                       | `connection_timeout`      | `504`  |
 * | Connection reset                         | `connection_terminated`   | `502`  |
 * | TLS certificate failure                  | `tls_certificate_error`   | `502`  |
 * | Other TLS failure                        | `tls_protocol_error`      | `502`  |
 * | Any other failure                        | `destination_unavailable` | `502`  |
 *
 * > [!NOTE]
 * > Failures are told apart by the `code` the platform states on the cause of the error, as Node.js and Deno do.
 * > Browsers state none, deliberately hiding why an exchange failed, so every failure there is answered as an
 * > unavailable destination. The reason phrase still states the message the browser raised.
 *
 * The middleware is best declared late in a chain, right above the transport, so that the layers above it see every
 * failure as a response. {@link throttle!throttle throttle} then retries the transient ones, such as timeouts and
 * connection resets, and relays permanent ones, such as certificate failures, as they stand. Likewise,
 * {@link monitor!monitor monitor} logs each failure with the reason stated by the response answering it.
 *
 * > [!TIP]
 * > Restating a problem rebuilds a response from what the problem retains, so header fields the origin stated, such as
 * > `Retry-After`, are lost. {@link reject!reject reject} is thus best declared above this middleware rather than
 * > below it, so that it raises problems for the responses this middleware answers rather than the converse.
 *
 * @returns A {@link Middleware} wrapping a {@link Fetch} implementation with one answering every failed exchange with
 *     a synthetic response rather than a rejection, but for a caller abort
 *
 * @see {@link https://www.rfc-editor.org/rfc/rfc9209 RFC 9209 - The Proxy-Status HTTP Response Header Field}
 * @see {@link https://www.rfc-editor.org/rfc/rfc9457 RFC 9457 - Problem Details for HTTP APIs}
 */
export function resolve(): Middleware {

	return fetch => (input, init) => {

		if ( isString(input) && !URL.canParse(input) ) { // only a raw string may be malformed

			return Promise.resolve(createProxyResponse(input, "http_request_error", "malformed resource URL"));

		} else {

			// the executor turns a failure thrown outright by the layers below into a rejection answered as any other

			return new Promise<Response>(settle => settle(fetch(input, init))).catch((error: unknown) => {

				if ( isError(error) && error.name === "AbortError" ) { // a caller abort is relayed, as fetch does

					throw error;

				} else {

					return answer(getTarget(input).href, error);

				}

			});

		}

	};

}


////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////

/**
 * Answers a failed exchange.
 *
 * @param target The URL of the exchange being answered
 * @param error The value the exchange failed with
 *
 * @returns A response restating `error` if it is a problem stating the status of an origin response; a response
 *     stating the proxy error type `error` is classified under otherwise
 */
function answer(target: string, error: unknown): Response {

	if ( isProblem(error) ) {

		const { status } = error;

		return status !== undefined && status >= OriginStatusFloor && status <= OriginStatusCeiling
			? createProblemResponse(target, { ...error, status })
			: createProxyResponse(target, "destination_unavailable", error.detail ?? error.title ?? "");

	} else {

		return createProxyResponse(target, classify(error), getFailure(error));

	}

}

/**
 * Classifies why an exchange failed.
 *
 * Reads the name of the error and the `code` of its cause, as a platform states the actual reason only there. A
 * failure stating neither, as every browser failure does, is read as an unavailable destination.
 *
 * @param error The value the exchange failed with
 *
 * @returns The proxy error type naming why the exchange failed
 */
function classify(error: unknown): ProxyError {

	const code = getFailureCode(error) ?? "";

	return isError(error) && error.name === "TimeoutError" ? "connection_timeout"
		: FailureCodes.find(([pattern]) => pattern.test(code))?.[1] ?? "destination_unavailable";

}
