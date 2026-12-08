import http from "node:http";
import https from "node:https";
import { lookup } from "node:dns/promises";
import { isIP } from "node:net";
import ipaddr from "ipaddr.js";
import { load } from "cheerio";

export function isPublicAddress(address) {
  try {
    const ip = ipaddr.process(address);
    return ip.range() === "unicast";
  } catch {
    return false;
  }
}
export async function resolvePublic(url, resolver = lookup) {
  if (
    !["http:", "https:"].includes(url.protocol) ||
    url.username ||
    url.password ||
    (url.port && !["80", "443"].includes(url.port))
  )
    throw new Error("Unsupported URL");
  const host = url.hostname.replace(/^\[|\]$/g, "");
  const addresses = isIP(host)
    ? [{ address: host, family: isIP(host) }]
    : await resolver(host, { all: true, verbatim: true });
  if (!addresses.length || addresses.some((a) => !isPublicAddress(a.address)))
    throw new Error("Destination is not public");
  return addresses[0];
}
// Pin the validated address in the socket lookup while preserving the original Host and TLS name.
export function requestPage(url, address, signal) {
  return new Promise((resolve, reject) => {
    const request = (url.protocol === "https:" ? https : http).request(
      url,
      {
        method: "GET",
        signal,
        agent: false,
        headers: {
          "User-Agent": "UntangleMetadata/1.0",
          Accept: "text/html,application/xhtml+xml",
          "Accept-Encoding": "identity",
        },
        lookup: (_hostname, options, callback) =>
          options.all
            ? callback(null, [address])
            : callback(null, address.address, address.family),
      },
      (response) => {
        const status = response.statusCode || 0;
        if ([301, 302, 303, 307, 308].includes(status)) {
          response.destroy();
          resolve({ redirect: response.headers.location });
          return;
        }
        if (status < 200 || status >= 300) {
          response.destroy();
          reject(new Error(`Page returned HTTP ${status}`));
          return;
        }
        if (
          !/^(text\/html|application\/xhtml\+xml)(;|$)/i.test(
            response.headers["content-type"] || "",
          )
        ) {
          response.destroy();
          reject(new Error("Page is not HTML"));
          return;
        }
        if (
          response.headers["content-encoding"] &&
          response.headers["content-encoding"] !== "identity"
        ) {
          response.destroy();
          reject(new Error("Compressed response unsupported"));
          return;
        }
        let size = 0;
        const chunks = [];
        response.on("data", (chunk) => {
          size += chunk.length;
          if (size > 1_000_000) {
            response.destroy(new Error("Page exceeds 1 MB"));
            return;
          }
          chunks.push(chunk);
        });
        response.on("error", reject);
        response.on("end", () =>
          resolve({ html: Buffer.concat(chunks).toString("utf8") }),
        );
      },
    );
    request.on("error", reject);
    request.end();
  });
}
export function extractMetadata(html) {
  const $ = load(html);
  $("script,style,noscript").remove();
  const clean = (text, max) =>
    String(text || "")
      // oxlint-disable-next-line no-control-regex -- Strip controls from imported page text.
      .replace(/[\u0000-\u001f]/g, " ")
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, max);
  return {
    title: clean(
      $('meta[property="og:title"]').attr("content") ||
        $("title").first().text(),
      500,
    ),
    description: clean(
      $('meta[name="description"]').attr("content") ||
        $('meta[property="og:description"]').attr("content"),
      2000,
    ),
  };
}
export async function fetchMetadata(
  input,
  { resolver = lookup, request = requestPage, timeout = 15000 } = {},
) {
  const signal = AbortSignal.timeout(timeout);
  const aborted = new Promise((_, reject) =>
    signal.addEventListener(
      "abort",
      () => reject(new Error("Metadata request timed out")),
      { once: true },
    ),
  );
  return Promise.race([
    (async () => {
      let url = new URL(input);
      for (let redirects = 0; redirects <= 5; redirects++) {
        signal.throwIfAborted();
        const address = await resolvePublic(url, resolver);
        signal.throwIfAborted();
        const response = await request(url, address, signal);
        if (response.html !== undefined) return extractMetadata(response.html);
        if (!response.redirect) throw new Error("Redirect has no destination");
        url = new URL(response.redirect, url);
      }
      throw new Error("Too many redirects");
    })(),
    aborted,
  ]);
}
