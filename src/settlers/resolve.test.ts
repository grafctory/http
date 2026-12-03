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

import { describe, expect, it, type Mock, vi } from "vitest";
import { getProxyError } from "../index.core.js";
import { BadGateway, BadRequest, type Fetch, GatewayTimeout, NetworkError, NotFound } from "../index.js";
import { reject } from "./reject.js";
import { resolve } from "./resolve.js";


const url = "https://api.example.com/data";


/**
 * Creates a mock fetch answering with the given response.
 */
function serving(response: Response = new Response()): Mock<Fetch> {

	return vi.fn<Fetch>().mockResolvedValue(response);

}

/**
 * Creates a mock fetch failing every exchange with the given value.
 */
function failing(error: unknown): Mock<Fetch> {

	return vi.fn<Fetch>().mockRejectedValue(error);

}


////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////

describe("resolve()", () => {

	describe("answered exchanges", () => {

		it.each([
			[ "a successful", new Response() ],
			[ "an unsuccessful", new Response(null, { status: NotFound }) ]
		])("should relay %s response unchanged", async (_, response) => {

			await expect(resolve()(serving(response))(url)).resolves.toBe(response);

		});

		it("should relay exchanges as they stand", async () => {

			const mock = serving();
			const init: RequestInit = { method: "POST", body: "content" };

			await resolve()(mock)(url, init);

			expect(mock).toHaveBeenCalledWith(url, init);

		});

	});

	describe("malformed targets", () => {

		it("should answer a malformed target with a request error", async () => {

			const response = await resolve()(serving())("not a URL");

			expect(response.status).toBe(BadRequest);
			expect(getProxyError(response)).toBe("http_request_error");
			expect(response.url).toBe("not a URL");

		});

		it("should not relay an exchange stating a malformed target", async () => {

			const mock = serving();

			await resolve()(mock)("not a URL");

			expect(mock).not.toHaveBeenCalled();

		});

	});

	describe("transport failures", () => {

		/**
		 * Creates a transport failure caused by the given platform code.
		 */
		function caused(code: string): TypeError {

			return new TypeError("fetch failed", { cause: Object.assign(new Error(), { code }) });

		}


		it.each([
			[ "ENOTFOUND", "dns_error", BadGateway ],
			[ "EAI_AGAIN", "dns_timeout", GatewayTimeout ],
			[ "ECONNREFUSED", "connection_refused", BadGateway ],
			[ "UND_ERR_CONNECT_TIMEOUT", "connection_timeout", GatewayTimeout ],
			[ "ETIMEDOUT", "connection_timeout", GatewayTimeout ],
			[ "ECONNRESET", "connection_terminated", BadGateway ],
			[ "UND_ERR_SOCKET", "connection_terminated", BadGateway ],
			[ "EPIPE", "connection_terminated", BadGateway ],
			[ "CERT_HAS_EXPIRED", "tls_certificate_error", BadGateway ],
			[ "DEPTH_ZERO_SELF_SIGNED_CERT", "tls_certificate_error", BadGateway ],
			[ "SELF_SIGNED_CERT_IN_CHAIN", "tls_certificate_error", BadGateway ],
			[ "UNABLE_TO_VERIFY_LEAF_SIGNATURE", "tls_certificate_error", BadGateway ],
			[ "ERR_TLS_CERT_ALTNAME_INVALID", "tls_certificate_error", BadGateway ],
			[ "ERR_SSL_WRONG_VERSION_NUMBER", "tls_protocol_error", BadGateway ],
			[ "ERR_TLS_HANDSHAKE_TIMEOUT", "tls_protocol_error", BadGateway ],
			[ "EUNKNOWN", "destination_unavailable", BadGateway ]
		])("should answer a failure caused by <%s> with <%s>", async (code, error, status) => {

			const response = await resolve()(failing(caused(code)))(url);

			expect(response.status).toBe(status);
			expect(getProxyError(response)).toBe(error);

		});

		it.each([
			[ "a timed out exchange", new DOMException("timed out", "TimeoutError"), "connection_timeout", GatewayTimeout ],
			[ "a failure stating no cause", new TypeError("Failed to fetch"), "destination_unavailable", BadGateway ],
			[ "a failure whose cause states no code", new TypeError("fetch failed", { cause: new Error("refused") }), "destination_unavailable", BadGateway ]
		])("should answer %s with <%s>", async (_, failure, error, status) => {

			const response = await resolve()(failing(failure))(url);

			expect(response.status).toBe(status);
			expect(getProxyError(response)).toBe(error);

		});

		it("should state the reason of a failure as the reason phrase and in the proxy status", async () => {

			const response = await resolve()(failing(caused("ECONNREFUSED")))(url);

			expect(response.statusText).toBe("fetch failed (ECONNREFUSED)");
			expect(response.headers.get("proxy-status"))
				.toBe("grafctory; error=connection_refused; details=\"fetch failed (ECONNREFUSED)\"");

		});

		it("should describe a failure in a problem body naming the target", async () => {

			const response = await resolve()(failing(caused("ECONNREFUSED")))(url);

			expect(response.headers.get("content-type")).toBe("application/problem+json");
			expect(await response.json()).toEqual({
				status: BadGateway,
				detail: "fetch failed (ECONNREFUSED)",
				instance: url
			});

		});

		it.each([
			[ "a string", url ],
			[ "a URL", new URL(url) ],
			[ "a request", new Request(url) ]
		])("should state the target stated by %s input as the URL, on clones too", async (_, input) => {

			const response = await resolve()(failing(new TypeError("network error")))(input);

			expect(response.url).toBe(url);
			expect(response.clone().url).toBe(url);

		});

		it("should answer a failure thrown outright by the layers below", async () => {

			const throwing: Fetch = () => { throw caused("ECONNREFUSED"); };

			const response = await resolve()(throwing)(url);

			expect(getProxyError(response)).toBe("connection_refused");

		});

	});

	describe("problems", () => {

		it.each([ 300, NotFound, 599 ])("should restate a problem stating the origin status <%i> under that status", async status => {

			const response = await resolve()(failing({ status, detail: "origin failure" }))(url);

			expect(response.status).toBe(status);
			expect(response.statusText).toBe("origin failure");
			expect(response.url).toBe(url);

		});

		it("should state no proxy error for a problem stating an origin status", async () => {

			const response = await resolve()(failing({ status: NotFound, detail: "Not Found" }))(url);

			expect(getProxyError(response)).toBeUndefined();

		});

		it("should restate a problem stating an origin status in a problem body naming the target", async () => {

			const response = await resolve()(failing({ status: NotFound, detail: "Not Found", report: "missing" }))(url);

			expect(response.headers.get("content-type")).toBe("application/problem+json");
			expect(await response.json()).toEqual({
				status: NotFound,
				detail: "Not Found",
				report: "missing",
				instance: url
			});

		});

		it.each([
			[ "a network error status", { status: NetworkError, detail: "fetch error" } ],
			[ "no status", { detail: "fetch error" } ],
			[ "a successful status", { status: 200, detail: "fetch error" } ],
			[ "a status below the redirection range", { status: 299, detail: "fetch error" } ],
			[ "a status above the range a response admits", { status: 600, detail: "fetch error" } ]
		])("should answer a problem stating %s as an unavailable destination", async (_, problem) => {

			const response = await resolve()(failing(problem))(url);

			expect(response.status).toBe(BadGateway);
			expect(getProxyError(response)).toBe("destination_unavailable");
			expect(response.statusText).toBe("fetch error");

		});

		it("should state the title of a problem stating no detail nor origin status as the reason phrase", async () => {

			const response = await resolve()(failing({ title: "Fetch Error" }))(url);

			expect(response.statusText).toBe("Fetch Error");

		});

		it("should restate the problem reject() raises for an unsuccessful response", async () => {

			const origin = new Response("missing", {
				status: NotFound,
				statusText: "Not Found",
				headers: { "Content-Type": "text/plain" }
			});

			const response = await resolve()(reject()(serving(origin)))(url);

			expect(response.status).toBe(NotFound);
			expect(await response.json()).toEqual({
				status: NotFound,
				detail: "Not Found",
				report: "missing",
				instance: url
			});

		});

	});

	describe("other values", () => {

		it.each([
			[ "a string", "refused" ],
			[ "undefined", undefined ],
			[ "a plain object", { balance: 30 } ]
		])("should answer %s as an unavailable destination", async (_, value) => {

			const response = await resolve()(failing(value))(url);

			expect(response.status).toBe(BadGateway);
			expect(getProxyError(response)).toBe("destination_unavailable");

		});

	});

	describe("aborted exchanges", () => {

		it("should relay an abort as a rejection", async () => {

			const abort = new DOMException("aborted", "AbortError");

			await expect(resolve()(failing(abort))(url)).rejects.toBe(abort);

		});

	});

});
