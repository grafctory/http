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
import { BadGateway, type Fetch, NetworkError } from "../index.js";
import { isProblem, type Problem, reject, toProblem } from "./reject.js";
import { resolve } from "./resolve.js";


const url = "https://api.example.com/data";


////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////

describe("isProblem()", () => {

	it.each([
		[ "type", { type: "about:blank" } ],
		[ "status", { status: 404 } ],
		[ "title", { title: "Not Found" } ],
		[ "detail", { detail: "Resource /api/users/123 does not exist" } ],
		[ "instance", { instance: "/api/users/123" } ],
		[ "report", { report: { timestamp: "2025-12-02T10:30:00Z" } } ]
	])("should accept an object carrying %s alone", async (_, value) => {

		expect(isProblem(value)).toBeTruthy();

	});

	it("should accept a member present with an undefined value", async () => {

		expect(isProblem({ status: undefined })).toBeTruthy();

	});

	it("should accept extension members alongside a known member", async () => {

		expect(isProblem({ status: 404, balance: 30, accounts: [ "/account/12345" ] })).toBeTruthy();

	});

	it.each([
		[ "an empty object", {} ],
		[ "only extension members", { balance: 30 } ]
	])("should reject an object carrying no known member: %s", async (_, value) => {

		expect(isProblem(value)).toBeFalsy();

	});

	it.each([
		[ "type", { type: 0 } ],
		[ "status", { status: "404" } ],
		[ "title", { title: 0 } ],
		[ "detail", { detail: 0 } ],
		[ "instance", { instance: 0 } ],
		[ "report", { report: () => undefined } ]
	])("should reject an object carrying a malformed %s member", async (_, value) => {

		expect(isProblem(value)).toBeFalsy();

	});

	it.each([
		[ "null", null ],
		[ "undefined", undefined ],
		[ "a string", "Not Found" ],
		[ "a number", 404 ],
		[ "an array", [ { status: 404 } ] ],
		[ "an error", new Error("Network error") ]
	])("should reject %s", async (_, value) => {

		expect(isProblem(value)).toBeFalsy();

	});

});

describe("toProblem()", () => {

	it("should take a problem as it stands", async () => {

		expect(toProblem({ status: 404, detail: "Not Found", balance: 30 }))
			.toEqual({ status: 404, detail: "Not Found", balance: 30 });

	});

	it("should convert an error to its name and message alone", async () => {

		const error = new Error("Network error", { cause: new TypeError("Failed to fetch") });

		expect(toProblem(error)).toStrictEqual({ status: NetworkError, title: "Error", detail: "Network error" });

	});

	it.each([
		[ "an object", { balance: 30 } ],
		[ "a scalar", "Network error" ]
	])("should carry %s as report", async (_, value) => {

		expect(toProblem(value)).toEqual({ status: NetworkError, report: value });

	});

	it.each([
		[ "undefined", undefined, "undefined" ],
		[ "a function", () => undefined, "() => undefined" ]
	])("should render %s as detail", async (_, value, detail) => {

		expect(toProblem(value)).toEqual({ status: NetworkError, detail });

	});

	it("should return an immutable problem", async () => {

		expect(Object.isFrozen(toProblem({ status: 404 }))).toBeTruthy();

	});

});

describe("reject()", () => {

	/**
	 * Creates a mock fetch answering with the given response.
	 */
	function serving(response: Response): Mock<Fetch> {

		return vi.fn<Fetch>().mockResolvedValue(response);

	}

	/**
	 * Creates an unsuccessful response stating the given body under the given media type.
	 */
	function failing(body: BodyInit | null, type?: string): Response {

		return new Response(body, {
			status: 400,
			statusText: "Bad Request",
			headers: type === undefined ? {} : { "Content-Type": type }
		});

	}

	/**
	 * Performs an exchange answered with the given response, reporting the value it is rejected with.
	 */
	async function rejecting(response: Response): Promise<unknown> {

		return reject()(serving(response))(url).then(
			() => expect.unreachable("an unsuccessful response was resolved"),
			(error: unknown) => error
		);

	}


	describe("successful responses", () => {

		it.each([ 200, 204, 299 ])("should resolve with a response stating <%i> unchanged", async status => {

			const response = new Response(null, { status });

			await expect(reject()(serving(response))(url)).resolves.toBe(response);

		});

		it("should relay exchanges as they stand", async () => {

			const mock = serving(new Response());
			const init: RequestInit = { method: "POST", body: "content" };

			await reject()(mock)(url, init);

			expect(mock).toHaveBeenCalledWith(url, init);

		});

	});

	describe("unsuccessful responses", () => {

		it.each([ 304, 404, 500 ])("should reject a response stating <%i> with its status and reason phrase", async status => {

			const response = new Response(null, { status, statusText: "Failure" });

			expect(await rejecting(response)).toStrictEqual({ status, detail: "Failure" });

		});

		it.each([
			[ "a bodiless response", failing(null) ],
			[ "a response stating a problem body", failing(JSON.stringify({ title: "Failure" }), "application/problem+json") ]
		])("should reject %s with an immutable problem", async (_, response) => {

			expect(Object.isFrozen(await rejecting(response))).toBeTruthy();

		});

	});

	describe("problem bodies", () => {

		it("should adopt a problem body as the problem", async () => {

			const body = { type: "validation-error", detail: "Invalid email", fields: [ "email" ] };

			expect(await rejecting(failing(JSON.stringify(body), "application/problem+json")))
				.toStrictEqual({ status: 400, ...body });

		});

		it("should let the members of a problem body take precedence over the status and reason phrase", async () => {

			const body = { status: 409, detail: "Conflict" };

			expect(await rejecting(failing(JSON.stringify(body), "application/problem+json"))).toStrictEqual(body);

		});

		it("should state the status and reason phrase where a problem body states none", async () => {

			const body = { title: "Validation Error" };

			expect(await rejecting(failing(JSON.stringify(body), "application/problem+json; charset=utf-8")))
				.toStrictEqual({ status: 400, detail: "Bad Request", title: "Validation Error" });

		});

		it("should report a problem body stating no problem", async () => {

			const body = { fields: [ "email" ] };

			expect(await rejecting(failing(JSON.stringify(body), "application/problem+json")))
				.toStrictEqual({ status: 400, detail: "Bad Request", report: body });

		});

	});

	describe("text bodies", () => {

		it.each([
			"text/plain",
			"text/plain; charset=utf-8"
		])("should report a <%s> body as text", async type => {

			expect(await rejecting(failing("Invalid request parameters", type)))
				.toStrictEqual({ status: 400, detail: "Bad Request", report: "Invalid request parameters" });

		});

	});

	describe("JSON bodies", () => {

		it.each([
			"application/json",
			"application/json; charset=utf-8",
			"application/ld+json"
		])("should report a <%s> body as parsed JSON", async type => {

			const body = { "@context": "http://schema.org", "errors": [ "field1", "field2" ] };

			expect(await rejecting(failing(JSON.stringify(body), type)))
				.toStrictEqual({ status: 400, detail: "Bad Request", report: body });

		});

		it("should report a JSON body resembling a problem rather than adopt it", async () => {

			const body = { status: 404, detail: "inner detail" };

			expect(await rejecting(failing(JSON.stringify(body), "application/json")))
				.toStrictEqual({ status: 400, detail: "Bad Request", report: body });

		});

	});

	describe("unreadable bodies", () => {

		/**
		 * Creates a body failing as it is read.
		 */
		function broken(): ReadableStream {

			return new ReadableStream({ start: controller => controller.error(new Error("broken")) });

		}


		it.each([
			[ "a text body failing to be read", broken(), "text/plain" ],
			[ "a JSON body failing to be read", broken(), "application/json" ],
			[ "a malformed JSON body", "{", "application/json" ],
			[ "a malformed problem body", "{", "application/problem+json" ]
		])("should reject %s with no report", async (_, body, type) => {

			expect(await rejecting(failing(body, type))).toStrictEqual({ status: 400, detail: "Bad Request" });

		});

	});

	describe("other bodies", () => {

		it.each([
			[ "a <text/html> body", "text/html" ],
			[ "an <application/xml> body", "application/xml" ],
			[ "a body stating no media type", undefined ]
		])("should reject %s with no report", async (_, type) => {

			// an untyped blob, as a string body would be implicitly typed as `text/plain`

			expect(await rejecting(failing(new Blob([ "<error/>" ]), type)))
				.toStrictEqual({ status: 400, detail: "Bad Request" });

		});

	});

	describe("rejections", () => {

		it.each([
			[ "a transport failure", new TypeError("Failed to fetch") ],
			[ "a failure raised by a middleware", new Error("broken") ],
			[ "an abort", new DOMException("aborted", "AbortError") ],
			[ "a problem", { status: 404, detail: "Not Found" } satisfies Problem ]
		])("should relay %s unchanged", async (_, error) => {

			await expect(reject()(vi.fn<Fetch>().mockRejectedValue(error))(url)).rejects.toBe(error);

		});

		it("should relay the problem raised by an inner reject() unchanged", async () => {

			const response = failing("Resource not found", "text/plain");

			await expect(reject()(reject()(serving(response)))(url)).rejects
				.toStrictEqual({ status: 400, detail: "Bad Request", report: "Resource not found" });

		});

	});

	describe("pairing with resolve()", () => {

		it("should raise the problem a resolve() declared after it describes", async () => {

			const cause = Object.assign(new Error(), { code: "ECONNREFUSED" });
			const failure = vi.fn<Fetch>().mockRejectedValue(new TypeError("fetch failed", { cause }));

			await expect(reject()(resolve()(failure))(url)).rejects.toStrictEqual({
				status: BadGateway,
				detail: "fetch failed (ECONNREFUSED)",
				instance: url
			});

		});

	});

});
