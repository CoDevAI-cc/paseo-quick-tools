import dns from "node:dns";
import https from "node:https";
import net from "node:net";

dns.setDefaultResultOrder("ipv4first");
net.setDefaultAutoSelectFamily(false);

const DEFAULT_TIMEOUT_MS = 30000;
const MAX_REDIRECTS = 5;
const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);

export function createKeepAliveAgent() {
  return new https.Agent({ keepAlive: true });
}

function stripAuthorizationHeader(headers) {
  const next = {};
  for (const [key, value] of Object.entries(headers)) {
    if (key.toLowerCase() !== "authorization") {
      next[key] = value;
    }
  }
  return next;
}

function sendSingleHttpsRequest(parsedUrl, { method, headers, body, agent, timeoutMs }) {
  return new Promise((resolve, reject) => {
    let settled = false;
    const failOnce = (err) => {
      if (settled) return;
      settled = true;
      reject(err);
    };

    const req = https.request(
      parsedUrl,
      {
        agent,
        method,
        headers,
        signal: AbortSignal.timeout(timeoutMs),
      },
      (res) => {
        const chunks = [];
        res.on("error", failOnce);
        res.on("data", (chunk) => chunks.push(chunk));
        res.on("close", () => {
          if (!res.complete) {
            failOnce(new Error(`Response stream closed prematurely for ${parsedUrl.href}`));
          }
        });
        res.on("end", () => {
          if (settled) return;
          settled = true;
          resolve({
            status: res.statusCode ?? 0,
            headers: res.headers,
            text: Buffer.concat(chunks).toString("utf8"),
          });
        });
      },
    );

    req.setTimeout(timeoutMs, () => {
      req.destroy(new Error(`HTTPS ${method} ${parsedUrl.href} timed out after ${timeoutMs}ms`));
    });
    req.on("error", failOnce);

    if (body !== undefined) {
      req.end(body);
    } else {
      req.end();
    }
  });
}

/**
 * Perform an HTTPS request with IPv4-first DNS, optional keep-alive agent, bounded redirects,
 * stream error/premature-close guards, and both idle and total request timeouts.
 */
export async function requestHttps(url, options = {}, redirectCount = 0) {
  const parsedUrl = new URL(url);
  if (parsedUrl.protocol !== "https:") {
    throw new Error(`Unsupported protocol '${parsedUrl.protocol}' for ${parsedUrl.href}`);
  }

  const method = (options.method ?? "GET").toUpperCase();
  const headers = options.headers ?? {};
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const response = await sendSingleHttpsRequest(parsedUrl, {
    method,
    headers,
    body: options.body,
    agent: options.agent,
    timeoutMs,
  });

  const locationHeader = response.headers.location;
  if (REDIRECT_STATUSES.has(response.status) && typeof locationHeader === "string") {
    if (redirectCount >= MAX_REDIRECTS) {
      throw new Error(`Exceeded ${MAX_REDIRECTS} HTTPS redirects for ${parsedUrl.href}`);
    }
    const nextUrl = new URL(locationHeader, parsedUrl);
    if (nextUrl.protocol !== "https:") {
      throw new Error(`Refusing non-HTTPS redirect to ${nextUrl.href}`);
    }
    const downgradeToGet =
      response.status === 303 ||
      ((response.status === 301 || response.status === 302) && method === "POST");
    const nextHeaders =
      nextUrl.origin === parsedUrl.origin ? headers : stripAuthorizationHeader(headers);

    return requestHttps(
      nextUrl.href,
      {
        ...options,
        method: downgradeToGet ? "GET" : method,
        body: downgradeToGet ? undefined : options.body,
        headers: nextHeaders,
      },
      redirectCount + 1,
    );
  }

  return {
    status: response.status,
    ok: response.status >= 200 && response.status < 300,
    text: response.text,
  };
}
