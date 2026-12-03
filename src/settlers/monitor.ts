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
 * Requests, responses and failures are relayed untouched, whatever is reported.
 *
 * **Usage**
 *
 * ```typescript
 * import { createFetch } from "@grafctory/http";
 * import { monitor } from "@grafctory/http/monitor";
 * import { resolve } from "@grafctory/http/resolve";
 *
 * const client = createFetch(
 *   monitor(console),
 *   resolve() // declared after monitor: failures are logged as the responses answering them
 * );
 * ```
 *
 * @module
 */

import { isError, isString } from "@grafctory/core";
import { clip } from "@grafctory/core/strings";
import { getFailure, getMethod, getProxyError, getTarget } from "../index.core.js";
import type { Fetch, Middleware } from "../index.js";


/**
 * The maximum number of characters a resource URL is reported with.
 *
 * Longer URLs are clipped before they reach the log, so that an entry stays on a single line while retaining the
 * leading part that tells the resource apart.
 */
const URLClipLimit = 80;


////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////

/**
 * Creates an exchange monitoring middleware.
 *
 * Wraps a {@link Fetch} implementation, reporting every exchange as it is performed and leaving requests, responses
 * and failures otherwise untouched.
 *
 * Every entry opens with the method and the target URL of the exchange, the method reported in uppercase and the URL
 * clipped so that entries stay uniform and on a single line, and states the outcome once the response is in:
 *
 * - **Request is sent**: reported to `logger.info`, a malformed URL reported as stated
 * - **Response is not `ok`** (non-2xx `status`): its `status` and `statusText` are reported to `logger.warn`, followed
 *   by the error type its `Proxy-Status` field states, if any, in brackets
 * - **Response is `ok`** (2xx `status`) and served from a cache: its `status` is reported to `logger.info`, alongside a
 *   note stating the content came from a cache, as told by the `Age` field only a cache states
 * - **Response is `ok`** (2xx `status`) and served by the origin: nothing further is reported, leaving a plain
 *   exchange to the single entry stating it was performed
 * - **Exchange fails** without a response, as when the resource cannot be reached: the error message is reported to
 *   `logger.warn`, followed by the `code` or else the message of its `cause` where it states one, so that a failure
 *   names the resource it concerns and the reason behind a generic message; the failure is then relayed as it stands
 * - **Exchange is aborted** by the caller: reported to `logger.info` and relayed as it stands
 *
 * Alongside the entries, the busy status of the client is stated to `logger.busy`: `true` as the first exchange is
 * relayed and `false` as the last one in flight is answered, whether it failed or not, so that a waiting indicator is
 * driven without the call sites keeping count. A request stating a malformed URL is never sent, so it leaves the busy
 * status untouched, even while other exchanges are still in flight.
 *
 * A logger takes on only the concerns it is interested in: every member is optional and whatever it doesn't state is
 * not reported.
 *
 * Requests are inspected as they are stated, rather than normalised into
 * {@link https://developer.mozilla.org/docs/Web/API/Request `Request`} objects, so that a body carried by the request
 * reaches the layers below untouched.
 *
 * > [!TIP]
 * > Declare {@link resolve!resolve resolve} below this middleware, so that failed exchanges reach it as responses
 * > stating why they failed: a malformed URL, for instance, is then reported with the `400` answering it, and a
 * > refused connection with the `502` and the `connection_refused` error type answering it.
 *
 * @param logger The logger exchanges are reported to, for instance the platform `console`
 * @param logger.busy Takes `true` as the client turns busy and `false` as it turns idle again
 * @param logger.info Takes an entry reporting a request as it is sent, a response served from a cache or an aborted
 *     exchange
 * @param logger.warn Takes an entry reporting an unsuccessful response or a failed exchange
 *
 * @returns A {@link Middleware} reporting every exchange it relays to `logger`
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

		// only a raw string may be malformed, and it is reported as stated, as parsing rejects whatever isn't well-formed

		const parsed = !isString(input) || URL.canParse(input);
		const target = clip(parsed ? getTarget(input).href : String(input), URLClipLimit);

		logger.info?.(`${method} ${target}`);

		if ( parsed && state.pending++ === 0 ) { logger.busy?.(true); } // a malformed URL is never sent

		try {

			// the executor turns a failure thrown outright by the layers below into a rejection reported as any other

			return await new Promise<Response>(settle => settle(fetch(input, init))).then(response => {

				if ( !response.ok ) {

					const error = getProxyError(response);

					logger.warn?.(`${method} ${target} >> ${response.status} ${response.statusText}${error ? ` [${error}]` : ""}`);

				} else if ( hit(response) ) {

					logger.info?.(`${method} ${target} >> ${response.status} Retrieved From Cache`);

				}

				return response;

			}, (error: unknown) => {

				if ( isError(error) && error.name === "AbortError" ) {

					logger.info?.(`${method} ${target} >> aborted`);

				} else {

					logger.warn?.(`${method} ${target} >> ${getFailure(error)}`);

				}

				throw error;

			});

		} finally { // the client is idle again however the exchange ends, answered or failed

			if ( parsed && --state.pending === 0 ) { logger.busy?.(false); }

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

}
