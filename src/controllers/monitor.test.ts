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
import { BadGateway, BadRequest, type Fetch, GatewayTimeout, InternalServerError } from "../index.js";
import { monitor } from "./monitor.js";


const url = "https://api.example.com/data";


/**
 * Creates a logger recording the entries and the busy statuses reported to it.
 */
function recording(): {

	readonly busy: Mock<(status: boolean) => void>;

	readonly info: Mock<(message: string) => void>;
	readonly warn: Mock<(message: string) => void>;

} {

	return { busy: vi.fn(), info: vi.fn(), warn: vi.fn() };

}

/**
 * Creates a mock fetch answering with the given response.
 */
function serving(response: Response = new Response()): Mock<Fetch> {

	return vi.fn<Fetch>().mockResolvedValue(response);

}

/**
 * Creates a response reporting itself as served from a cache, under the given `Age` field value.
 */
function cached(age: string): Response {

	return new Response(null, { headers: { "Age": age } });

}


////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////

describe("monitor()", () => {

	describe("malformed targets", () => {

		it("should report a malformed target as a warning", async () => {

			const logger = recording();

			await monitor(logger)(serving())("not a URL");

			expect(logger.warn).toHaveBeenCalledWith("GET not a URL >> malformed resource URL");

		});

		it("should answer a malformed target with a request error", async () => {

			const response = await monitor(recording())(serving())("not a URL");

			expect(response.status).toBe(BadRequest);
			expect(getProxyError(response)).toBe("http_request_error");
			expect(response.url).toBe("not a URL");

		});

		it("should not relay an exchange stating a malformed target", async () => {

			const mock = serving();
			const logger = recording();

			await monitor(logger)(mock)("not a URL");

			expect(mock).not.toHaveBeenCalled();
			expect(logger.info).not.toHaveBeenCalled();

		});

	});

	describe("relayed exchanges", () => {

		it("should report the method and the target of an exchange", async () => {

			const logger = recording();

			await monitor(logger)(serving())(url);

			expect(logger.info).toHaveBeenCalledWith(`GET ${url}`);

		});

		it("should report the method stated by the exchange options", async () => {

			const logger = recording();

			await monitor(logger)(serving())(url, { method: "POST" });

			expect(logger.info).toHaveBeenCalledWith(`POST ${url}`);

		});

		it("should report the method in uppercase", async () => {

			const logger = recording();

			await monitor(logger)(serving())(url, { method: "post" });

			expect(logger.info).toHaveBeenCalledWith(`POST ${url}`);

		});

		it("should report the method and the target stated by a request input", async () => {

			const logger = recording();

			await monitor(logger)(serving())(new Request(url, { method: "PUT" }));

			expect(logger.info).toHaveBeenCalledWith(`PUT ${url}`);

		});

		it("should report the method stated by the exchange options over the one stated by a request input", async () => {

			const logger = recording();

			await monitor(logger)(serving())(new Request(url, { method: "PUT" }), { method: "POST" });

			expect(logger.info).toHaveBeenCalledWith(`POST ${url}`);

		});

		it("should clip an overlong target", async () => {

			const long = `https://api.example.com/${"x".repeat(100)}`;
			const logger = recording();

			await monitor(logger)(serving())(long);

			expect(logger.info).toHaveBeenCalledWith(`GET ${long.slice(0, 79)}…`);

		});

		it("should relay exchanges as they stand", async () => {

			const response = new Response();
			const mock = serving(response);
			const init: RequestInit = { method: "POST", body: "content" };

			await expect(monitor(recording())(mock)(url, init)).resolves.toBe(response);

			expect(mock).toHaveBeenCalledWith(url, init);

		});

	});

	describe("answered exchanges", () => {

		it("should report an unsuccessful response as a warning", async () => {

			const logger = recording();

			const mock = serving(new Response(null, {
				status: InternalServerError,
				statusText: "Internal Server Error"
			}));

			await monitor(logger)(mock)(url);

			expect(logger.warn).toHaveBeenCalledWith(`GET ${url} >> 500 Internal Server Error`);

		});

		it("should report a response served from a cache", async () => {

			const logger = recording();

			await monitor(logger)(serving(cached("0")))(url);

			expect(logger.info).toHaveBeenLastCalledWith(`GET ${url} >> 200 Retrieved From Cache`);

		});

		it("should report a response an upstream cache aged", async () => {

			const logger = recording();

			await monitor(logger)(serving(cached("30")))(url);

			expect(logger.info).toHaveBeenLastCalledWith(`GET ${url} >> 200 Retrieved From Cache`);

		});

		it("should report a successful response served by the origin with the single entry stating the exchange", async () => {

			const logger = recording();

			await monitor(logger)(serving())(url);

			expect(logger.info).toHaveBeenCalledTimes(1);
			expect(logger.warn).not.toHaveBeenCalled();

		});

	});

	describe("failed exchanges", () => {

		/**
		 * Creates a mock fetch failing every exchange with the given error.
		 */
		function failing(error: Error): Mock<Fetch> {

			return vi.fn<Fetch>().mockRejectedValue(error);

		}


		it("should report a failed exchange as a warning", async () => {

			const logger = recording();

			await monitor(logger)(failing(new TypeError("network error")))(url);

			expect(logger.warn).toHaveBeenCalledWith(`GET ${url} >> network error`);

		});

		it("should report a failed exchange with a single warning", async () => {

			const logger = recording();

			await monitor(logger)(failing(new TypeError("network error")))(url);

			expect(logger.warn).toHaveBeenCalledTimes(1);

		});

		it("should report the code of the cause of a failed exchange", async () => {

			const logger = recording();
			const cause = Object.assign(new Error(), { code: "ETIMEDOUT" });

			await monitor(logger)(failing(new TypeError("fetch failed", { cause })))(url);

			expect(logger.warn).toHaveBeenCalledWith(`GET ${url} >> fetch failed (ETIMEDOUT)`);

		});

		it("should report the message of the cause of a failed exchange stating no code", async () => {

			const logger = recording();
			const cause = new Error("connection refused");

			await monitor(logger)(failing(new TypeError("fetch failed", { cause })))(url);

			expect(logger.warn).toHaveBeenCalledWith(`GET ${url} >> fetch failed (connection refused)`);

		});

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

			const cause = Object.assign(new Error(), { code });
			const response = await monitor(recording())(failing(new TypeError("fetch failed", { cause })))(url);

			expect(response.status).toBe(status);
			expect(getProxyError(response)).toBe(error);

		});

		it.each([
			[ "a timed out exchange", new DOMException("timed out", "TimeoutError"), "connection_timeout", GatewayTimeout ],
			[ "a failure stating no cause", new TypeError("Failed to fetch"), "destination_unavailable", BadGateway ],
			[ "a failure whose cause states no code", new TypeError("fetch failed", { cause: new Error("refused") }), "destination_unavailable", BadGateway ]
		])("should answer %s with <%s>", async (_, failure, error, status) => {

			const response = await monitor(recording())(failing(failure))(url);

			expect(response.status).toBe(status);
			expect(getProxyError(response)).toBe(error);

		});

		it("should state the reason of a failure as the reason phrase and in the proxy status", async () => {

			const cause = Object.assign(new Error(), { code: "ECONNREFUSED" });
			const response = await monitor(recording())(failing(new TypeError("fetch failed", { cause })))(url);

			expect(response.statusText).toBe("fetch failed (ECONNREFUSED)");
			expect(response.headers.get("proxy-status"))
				.toBe("grafctory; error=connection_refused; details=\"fetch failed (ECONNREFUSED)\"");

		});

		it("should state the target of a failed exchange as the URL", async () => {

			const response = await monitor(recording())(failing(new TypeError("network error")))(url);

			expect(response.url).toBe(url);

		});

	});

	describe("aborted exchanges", () => {

		/**
		 * Creates a mock fetch aborting every exchange.
		 */
		function aborting(): Mock<Fetch> {

			return vi.fn<Fetch>().mockRejectedValue(new DOMException("aborted", "AbortError"));

		}


		it("should relay an abort as a rejection", async () => {

			await expect(monitor(recording())(aborting())(url)).rejects.toHaveProperty("name", "AbortError");

		});

		it("should report an abort as information rather than as a warning", async () => {

			const logger = recording();

			await monitor(logger)(aborting())(url).catch(() => undefined);

			expect(logger.info).toHaveBeenLastCalledWith(`GET ${url} >> aborted`);
			expect(logger.warn).not.toHaveBeenCalled();

		});

		it("should state the client is idle after an exchange is aborted", async () => {

			const logger = recording();

			await monitor(logger)(aborting())(url).catch(() => undefined);

			expect(logger.busy.mock.calls).toEqual([ [ true ], [ false ] ]);

		});

	});

	describe("busy state", () => {

		/**
		 * Creates a mock fetch leaving every exchange in flight until `settle` answers them all at once.
		 */
		function stalling(): {

			readonly serving: Mock<Fetch>;
			readonly settle: () => void;

		} {

			const settlers: ((response: Response) => void)[] = []; // async latch: every stalled exchange parks here

			return {

				serving: vi.fn<Fetch>().mockImplementation(() => new Promise<Response>(resolve => {
					settlers.push(resolve);
				})),

				settle: () => settlers.forEach(settler => settler(new Response()))

			};

		}


		it("should state the client is busy while an exchange is in flight", async () => {

			const logger = recording();
			const { serving, settle } = stalling();

			const exchange = monitor(logger)(serving)(url);

			expect(logger.busy.mock.calls).toEqual([[true]]);

			settle();
			await exchange;

			expect(logger.busy.mock.calls).toEqual([[true], [false]]);

		});

		it("should state the client is busy once while concurrent exchanges are in flight", async () => {

			const logger = recording();
			const { serving, settle } = stalling();
			const client = monitor(logger)(serving);

			const exchanges = Promise.all([client(url), client(url)]);

			expect(logger.busy.mock.calls).toEqual([[true]]);

			settle();
			await exchanges;

			expect(logger.busy.mock.calls).toEqual([[true], [false]]);

		});

		it("should state the client is idle again after each sequential exchange", async () => {

			const logger = recording();
			const client = monitor(logger)(serving());

			await client(url);
			await client(url);

			expect(logger.busy.mock.calls).toEqual([[true], [false], [true], [false]]);

		});

		it("should state the client is idle after an exchange fails", async () => {

			const logger = recording();
			const failing = vi.fn<Fetch>().mockRejectedValue(new TypeError("network error"));

			await monitor(logger)(failing)(url);

			expect(logger.busy.mock.calls).toEqual([[true], [false]]);

		});

		it("should leave the busy state untouched by an exchange stating a malformed target", async () => {

			const logger = recording();

			await monitor(logger)(serving())("not a URL");

			expect(logger.busy).not.toHaveBeenCalled();

		});

	});

	describe("partial loggers", () => {

		it("should relay an exchange to a logger stating no members", async () => {

			const response = new Response();

			await expect(monitor({})(serving(response))(url)).resolves.toBe(response);

		});

		it("should answer a malformed target to a logger stating no members", async () => {

			const response = await monitor({})(serving())("not a URL");

			expect(response.status).toBe(BadRequest);

		});

		it("should answer a failed exchange to a logger stating no members", async () => {

			const failing = vi.fn<Fetch>().mockRejectedValue(new TypeError("network error"));

			const response = await monitor({})(failing)(url);

			expect(response.status).toBe(BadGateway);

		});

		it("should relay an abort to a logger stating no members", async () => {

			const aborting = vi.fn<Fetch>().mockRejectedValue(new DOMException("aborted", "AbortError"));

			await expect(monitor({})(aborting)(url)).rejects.toHaveProperty("name", "AbortError");

		});

	});

});
