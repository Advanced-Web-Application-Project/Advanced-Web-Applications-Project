import { readStaffDiscoveryEnvironment } from "./staffDiscoveryConfig.js";
import { isAbsolute } from "node:path";
import { readStripeEnvironment } from "./stripeConfig.js";
import { readCustomerMailEnvironment } from "./customerMailConfig.js";
import { isIP } from "node:net";

function readHttpOrigin(value, name = "FRONTEND_URL") {
  try {
    const url = new URL(value);
    if (
      !["http:", "https:"].includes(url.protocol) ||
      url.username ||
      url.password ||
      url.pathname !== "/" ||
      url.search ||
      url.hash
    ) {
      throw new Error();
    }
    return url.origin;
  } catch {
    throw new Error(`${name} must be an HTTP(S) origin`);
  }
}

export function readEnvironment(environment = process.env) {
  const databaseUrl = environment.DATABASE_URL;
  try {
    const url = new URL(databaseUrl);
    if (
      !["postgres:", "postgresql:"].includes(url.protocol) ||
      !url.hostname ||
      url.pathname.length < 2
    ) {
      throw new Error();
    }
  } catch {
    throw new Error(
      "DATABASE_URL must be a PostgreSQL connection URL with a database name",
    );
  }

  if (!environment.FRONTEND_URL) {
    throw new Error("FRONTEND_URL is required");
  }
  const portValue = environment.PORT ?? "3000";
  const port = Number(portValue);
  if (
    !/^\d+$/.test(String(portValue)) ||
    !Number.isInteger(port) ||
    port < 1 ||
    port > 65535
  ) {
    throw new Error("PORT must be an integer between 1 and 65535");
  }

  const mediaDirectory = environment.MEDIA_STORAGE_DIR?.trim() || null;
  if (mediaDirectory && !isAbsolute(mediaDirectory))
    throw new Error(
      "MEDIA_STORAGE_DIR must be an absolute path outside source/build directories",
    );
  return {
    discovery: readStaffDiscoveryEnvironment(environment),
    showcase: {
      accessToken: environment.TMDB_API_READ_ACCESS_TOKEN?.trim() || null,
    },
    mediaDirectory,
    databaseUrl,
    frontendUrl: readHttpOrigin(environment.FRONTEND_URL),
    staff: readStaffEnvironment(environment),
    customer: readCustomerEnvironment(environment),
    payments: readStripeEnvironment(environment),
    port,
  };
}

export function readStaffEnvironment(environment = process.env) {
  if (!environment.STAFF_FRONTEND_URL && !environment.STAFF_SESSION_SECRET)
    return null;
  const origin = readHttpOrigin(
    environment.STAFF_FRONTEND_URL,
    "STAFF_FRONTEND_URL",
  );
  const secret = environment.STAFF_SESSION_SECRET;
  if (
    typeof secret !== "string" ||
    !/^[A-Za-z0-9_-]{43}$/.test(secret) ||
    Buffer.from(secret, "base64url").toString("base64url") !== secret
  )
    throw new Error(
      "STAFF_SESSION_SECRET must be a private random 32-byte canonical base64url value",
    );
  if (origin === readHttpOrigin(environment.FRONTEND_URL))
    throw new Error("Staff and customer frontend origins must be distinct");
  const url = new URL(origin),
    secureCookies = url.protocol === "https:";
  if (
    !secureCookies &&
    (environment.NODE_ENV === "production" ||
      !["localhost", "127.0.0.1", "[::1]"].includes(url.hostname))
  )
    throw new Error(
      "HTTP staff origins are allowed only for loopback development; production requires HTTPS",
    );
  return {
    origin,
    secret,
    secureCookies,
    ...readProxyEnvironment(environment, "STAFF"),
  };
}

function readProxyEnvironment(environment, prefix) {
  const proxy = environment[`${prefix}_TRUST_PROXY_HOPS`] ?? "0";
  if (!["0", "1"].includes(String(proxy)))
    throw new Error(
      `${prefix}_TRUST_PROXY_HOPS must be 0 or 1; configure the verified deployment proxy boundary`,
    );
  let trustProxyCidrs;
  const configuredCidrs = environment[`${prefix}_TRUST_PROXY_CIDRS`];
  if (configuredCidrs !== undefined) {
    if (
      typeof configuredCidrs !== "string" ||
      !configuredCidrs.trim() ||
      String(proxy) !== "0"
    )
      throw new Error(
        `${prefix}_TRUST_PROXY_CIDRS requires a nonempty explicit IP/CIDR list and ${prefix}_TRUST_PROXY_HOPS=0 or unset`,
      );
    trustProxyCidrs = configuredCidrs.split(",").map((value) => value.trim());
    if (
      trustProxyCidrs.length > 32 ||
      trustProxyCidrs.some((value) => {
        const [address, prefix, ...extra] = value.split("/");
        const family = isIP(address);
        return (
          !family ||
          extra.length > 0 ||
          (prefix !== undefined &&
            (!/^[1-9][0-9]*$/.test(prefix) ||
              Number(prefix) > (family === 4 ? 32 : 128)))
        );
      })
    )
      throw new Error(
        `${prefix}_TRUST_PROXY_CIDRS must contain at most 32 explicit IPs/CIDRs; aliases and /0 ranges are forbidden`,
      );
  }
  return {
    trustProxyHops: Number(proxy),
    ...(trustProxyCidrs ? { trustProxyCidrs } : {}),
  };
}

export function readCustomerEnvironment(environment = process.env) {
  const secret = environment.CUSTOMER_SESSION_SECRET;
  if (!secret) return null;
  if (
    typeof secret !== "string" ||
    !/^[A-Za-z0-9_-]{43}$/.test(secret) ||
    Buffer.from(secret, "base64url").toString("base64url") !== secret
  )
    throw new Error(
      "CUSTOMER_SESSION_SECRET must be a private random 32-byte canonical base64url value",
    );
  const origin = readHttpOrigin(environment.FRONTEND_URL),
    url = new URL(origin),
    secureCookies = url.protocol === "https:";
  if (
    !secureCookies &&
    (environment.NODE_ENV === "production" ||
      !["localhost", "127.0.0.1", "[::1]"].includes(url.hostname))
  )
    throw new Error(
      "HTTP customer origins are allowed only for loopback development; production requires HTTPS",
    );
  const proxy = readProxyEnvironment(
    {
      ...environment,
      CUSTOMER_TRUST_PROXY_HOPS:
        environment.CUSTOMER_TRUST_PROXY_HOPS ??
        environment.STAFF_TRUST_PROXY_HOPS,
      CUSTOMER_TRUST_PROXY_CIDRS:
        environment.CUSTOMER_TRUST_PROXY_CIDRS ??
        environment.STAFF_TRUST_PROXY_CIDRS,
    },
    "CUSTOMER",
  );
  return {
    origin,
    secret,
    secureCookies,
    ...proxy,
    mail: readCustomerMailEnvironment(environment),
  };
}
