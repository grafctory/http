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
 * Exchange reporting middleware.
 *
 * Reports every exchange a client performs, as it is submitted and as it is answered, and states whether the client
 * is busy, so that what the client is doing is observable without the call sites taking care of it.
 *
 * Requests and responses are relayed untouched, whatever is reported. A request that yields no response, because its
 * URL is malformed or its exchange fails, is answered as an intermediary would on the origin's behalf, so that callers
 * handle every failure through a single channel: a response whose `ok` is `false`, whether the server or the
 * transport failed, and whose `Proxy-Status` field tells a failed exchange apart from a genuine server answer.
 *
 * **Usage**
 *
 * ```typescript
 * import { createFetch } from "@grafctory/http";
 * import { monitor } from "@grafctory/http/monitor";
 *
 * const client = createFetch(monitor(console));
 * ```
 *
 * @module
 */

import { isError, isString } from "@grafctory/core";
import { clip } from "@grafctory/core/strings";
import { createProxyResponse, getMethod, getTarget, type ProxyError } from "../index.core.js";
import type { Fetch, Middleware } from "../index.js";


/**
 * The maximum number of characters a resource URL is reported with.
 *
 * Longer URLs are clipped before they reach the log, so that an entry stays on a single line while retaining the
 * leading part that tells the resource apart.
 */
const URLClipLimit = 80;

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
 * Creates an exchange monitoring middleware.
 *
 * Wraps a {@link Fetch} implementation, reporting every exchange as it is performed and leaving requests and
 * responses otherwise untouched.
 *
 * Every entry opens with the method and the target URL of the exchange, the method reported in uppercase and the URL
 * clipped so that entries stay uniform and on a single line, and states the outcome once the response is in:
 *
 * - **Request states a malformed URL** (only a raw string may): reported to `logger.warn` and answered without being
 *   sent, with a `400` response stating the `http_request_error` proxy error
 * - **Request is sent**: reported to `logger.info`
 * - **Response is not `ok`** (non-2xx `status`): its `status` and `statusText` are reported to `logger.warn`
 * - **Response is `ok`** (2xx `status`) and served from a cache: its `status` is reported to `logger.info`, alongside a
 *   note stating the content came from a cache, as told by the `Age` field only a cache states
 * - **Response is `ok`** (2xx `status`) and served by the origin: nothing further is reported, leaving a plain
 *   exchange to the single entry stating it was performed
 * - **Exchange fails** without a response, as when the resource cannot be reached: the error message is reported to
 *   `logger.warn`, followed by the `code` or else the message of its `cause` where it states one, so that a failure
 *   names the resource it concerns and the reason behind a generic message; the exchange is then answered with a
 *   synthetic response, as described below
 * - **Exchange is aborted** by the caller: reported to `logger.info` and relayed as the rejection the caller asked for,
 *   as the platform `fetch` does
 *
 * A synthetic response answering a failed exchange states the target URL as its `url`, the reason reported to the log
 * as its `statusText`, and a `Proxy-Status` field naming the client, the RFC 9209 error type and the reason, under the
 * status RFC 9209 recommends for that type:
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
 * > unavailable destination; the reason phrase still states the message the browser reported.
 *
 * Alongside the entries, the busy status of the client is stated to `logger.busy`: `true` as the first exchange is
 * relayed and `false` as the last one in flight is answered, whether it failed or not, so that a waiting indicator is
 * driven without the call sites keeping count. A request stating a malformed URL is answered without being sent, so it
 * leaves the busy status untouched, even while other exchanges are still in flight.
 *
 * A logger takes on only the concerns it is interested in: every member is optional and whatever it doesn't state is
 * not reported.
 *
 * Requests are inspected as they are stated, rather than normalised into
 * {@link https://developer.mozilla.org/docs/Web/API/Request `Request`} objects, so that a body carried by the request
 * reaches the layers below untouched.
 *
 * Exchanges are reported as the caller states them, so the middleware is best declared early in a chain: a malformed
 * URL is screened out before it reaches a layer that would reject it outright, at the cost of reporting a request as
 * it was stated rather than as the layers below leave it. Layers declared above it see failed exchanges as synthetic
 * responses, so {@link throttle!throttle throttle} declared ahead of this middleware retries the transient ones, such
 * as timeouts and connection resets, while relaying permanent ones, such as certificate failures, as they stand.
 *
 * @param logger The logger exchanges are reported to, for instance the platform `console`
 * @param logger.busy Takes `true` as the client turns busy and `false` as it turns idle again
 * @param logger.info Takes an entry reporting a request as it is sent, a response served from a cache or an aborted
 *     exchange
 * @param logger.warn Takes an entry reporting a malformed URL, an unsuccessful response or a failed exchange
 *
 * @returns A {@link Middleware} reporting every exchange it relays to `logger`, and answering a request that yields no
 *     response, because its URL is malformed or its exchange fails, with a synthetic response rather than a rejection
 *
 * @see {@link https://www.rfc-editor.org/rfc/rfc9111#section-5.1 RFC 9111 § 5.1 - Age}
 * @see {@link https://www.rfc-editor.org/rfc/rfc9209 RFC 9209 - The Proxy-Status HTTP Response Header Field}
 */
export function monitor(logger: {

	readonly busy?: (status: boolean) => unknown

	readonly info?: (message: string) => unknown
	readonly warn?: (message: string) => unknown

}): Middleware {

	const state = {

		pending: 0 // exchanges in flight, shared by every exchange the middleware relays

	};

	// entries are reported as method calls, so that a logger supplied as a whole keeps its binding

	return fetch => async (input, init) => {

		const method = getMethod(input, init);

		if ( isString(input) && !URL.canParse(input) ) { // only a raw string may be malformed

			logger.warn?.(`${method} ${clip(input, URLClipLimit)} >> malformed resource URL`);

			return createProxyResponse(input, "http_request_error", "malformed resource URL");

		} else { // the target is parsed only once it is known to be well-formed, as parsing rejects whatever isn't

			const url = getTarget(input).href;
			const target = clip(url, URLClipLimit);

			logger.info?.(`${method} ${target}`);

			if ( state.pending++ === 0 ) { logger.busy?.(true); }

			try {

				return await fetch(input, init).then(response => {

					if ( !response.ok ) {

						logger.warn?.(`${method} ${target} >> ${response.status} ${response.statusText}`);

					} else if ( hit(response) ) {

						logger.info?.(`${method} ${target} >> ${response.status} Retrieved From Cache`);

					}

					return response;

				}, (error: unknown) => {

					if ( isError(error) && error.name === "AbortError" ) { // a caller cancellation is relayed, as native fetch does

						logger.info?.(`${method} ${target} >> aborted`);

						throw error;

					} else {

						const reason = failure(error);

						logger.warn?.(`${method} ${target} >> ${reason}`);

						return createProxyResponse(url, classify(error), reason);

					}

				});

			} finally { // the client is idle again however the exchange ends, answered or failed

				if ( --state.pending === 0 ) { logger.busy?.(false); }

			}

		}

	};


	/**
	 * Checks if a response was served from a cache.
	 *
	 * A response counts as served from a cache when it states an `Age`, as only a cache states one: the origin server
	 * delivers content that has yet to age, so a stated age reports content a cache has been holding, whether the
	 * caching layer below or one the exchange travelled through.
	 *
	 * @param response The response answered by the layers below
	 *
	 * @returns true if `response` was served from a cache; false otherwise
	 *
	 * @see {@link https://www.rfc-editor.org/rfc/rfc9111#section-5.1 RFC 9111 § 5.1 - Age}
	 */
	function hit(response: Response): boolean {

		return response.headers.has("age");

	}

	/**
	 * Describes why an exchange failed.
	 *
	 * Extends the message of the error with the `code` or else the message of its `cause`, as a client may state the
	 * actual reason only there, behind a generic message such as `fetch failed` that names no resource and no reason.
	 *
	 * @param error The error the exchange failed with
	 *
	 * @returns A description of `error`, followed by the reason stated by its cause in parentheses, if any
	 */
	function failure(error: unknown): string {

		const message = isError(error) ? error.message : String(error);
		const cause = isError(error) ? error.cause : undefined;

		const reason = !isError(cause) ? "" : code(error) ?? cause.message;

		return reason ? `${message} (${reason})` : message;

	}

	/**
	 * Classifies why an exchange failed.
	 *
	 * Reads the name of the error and the `code` of its cause, as a platform states the actual reason only there; a
	 * failure stating neither, as browsers report every failure, is read as an unavailable destination.
	 *
	 * @param error The error the exchange failed with
	 *
	 * @returns The proxy error type naming why the exchange failed
	 */
	function classify(error: unknown): ProxyError {

		const stated = code(error) ?? "";

		return isError(error) && error.name === "TimeoutError" ? "connection_timeout"
			: FailureCodes.find(([pattern]) => pattern.test(stated))?.[1] ?? "destination_unavailable";

	}

	/**
	 * Retrieves the code the cause of a failure states.
	 *
	 * @param error The error the exchange failed with
	 *
	 * @returns The `code` stated by the cause of `error`; `undefined` if `error` states no cause or its cause no code
	 */
	function code(error: unknown): undefined | string {

		const cause = isError(error) ? error.cause : undefined;

		return isError(cause) && "code" in cause && isString(cause.code) ? cause.code : undefined;

	}

}
