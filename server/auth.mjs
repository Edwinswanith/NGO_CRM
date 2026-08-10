import { createRemoteJWKSet, jwtVerify } from "jose";

export class AuthenticationError extends Error {
  constructor(message, status = 401) {
    super(message);
    this.name = "AuthenticationError";
    this.status = status;
  }
}

let cachedJwks;
let cachedJwksUrl;

export function entraEnabled() {
  return process.env.ENABLE_ENTRA_AUTH === "true";
}

export function productionDemoEnabled() {
  return (
    process.env.NODE_ENV === "production" &&
    process.env.ENABLE_PRODUCTION_DEMO === "true" &&
    process.env.ENABLE_DEMO_PERSONAS === "true" &&
    !entraEnabled()
  );
}

export function demoPersonasEnabled() {
  return (
    !entraEnabled() &&
    process.env.ENABLE_DEMO_PERSONAS !== "false" &&
    (process.env.NODE_ENV !== "production" || productionDemoEnabled())
  );
}

function bearerToken(req) {
  const authorization = String(req.header("authorization") || "");
  const match = authorization.match(/^Bearer\s+(.+)$/i);
  return match?.[1] || null;
}

async function verifyEntraToken(token) {
  const tenantId = process.env.ENTRA_TENANT_ID;
  const audience = process.env.ENTRA_API_AUDIENCE;
  if (!tenantId || !audience)
    throw new AuthenticationError(
      "Microsoft Entra authentication is not configured",
      503,
    );
  const issuer =
    process.env.ENTRA_ISSUER ||
    `https://login.microsoftonline.com/${tenantId}/v2.0`;
  const jwksUrl =
    process.env.ENTRA_JWKS_URL ||
    `https://login.microsoftonline.com/${tenantId}/discovery/v2.0/keys`;
  if (!cachedJwks || cachedJwksUrl !== jwksUrl) {
    cachedJwks = createRemoteJWKSet(new URL(jwksUrl));
    cachedJwksUrl = jwksUrl;
  }
  const { payload } = await jwtVerify(token, cachedJwks, {
    issuer,
    audience,
    algorithms: ["RS256"],
  });
  if (!payload.oid)
    throw new AuthenticationError(
      "The access token has no immutable user identifier",
    );
  return payload;
}

export async function resolveActor(req, db) {
  if (entraEnabled()) {
    const token = bearerToken(req);
    if (!token)
      throw new AuthenticationError(
        "A Microsoft Entra access token is required",
      );
    let payload;
    try {
      payload = await verifyEntraToken(token);
    } catch (error) {
      if (error instanceof AuthenticationError) throw error;
      throw new AuthenticationError(
        "The Microsoft Entra access token is invalid",
      );
    }
    const actor = await db
      .collection("users")
      .findOne({ externalOid: payload.oid });
    if (!actor)
      throw new AuthenticationError(
        "This Microsoft account is not provisioned in the CRM",
        403,
      );
    return actor;
  }

  if (!demoPersonasEnabled())
    throw new AuthenticationError("Authentication is not configured", 503);
  const userId = req.header("x-user-id") || "usr-maya";
  const actor = await db.collection("users").findOne({ _id: userId });
  if (!actor)
    throw new AuthenticationError(
      "The selected development persona does not exist",
      401,
    );
  return actor;
}
