import { put } from "@vercel/blob/client";

const selectedUserKey = "connected-growth-selected-user";
let accessTokenProvider = null;

export function setAccessTokenProvider(provider) {
  accessTokenProvider = provider;
}

export function getSelectedUserId() {
  return localStorage.getItem(selectedUserKey) || "usr-maya";
}

export function setSelectedUserId(userId) {
  localStorage.setItem(selectedUserKey, userId);
}

function authHeaders() {
  return accessTokenProvider
    ? accessTokenProvider().then((accessToken) =>
        accessToken
          ? { authorization: `Bearer ${accessToken}` }
          : { "x-user-id": getSelectedUserId() },
      )
    : Promise.resolve({ "x-user-id": getSelectedUserId() });
}

export async function api(path, options = {}) {
  const accessToken = accessTokenProvider ? await accessTokenProvider() : null;
  const response = await fetch(`/api${path}`, {
    ...options,
    headers: {
      "content-type": "application/json",
      ...(accessToken
        ? { authorization: `Bearer ${accessToken}` }
        : { "x-user-id": getSelectedUserId() }),
      ...(options.headers || {}),
    },
    body:
      options.body && typeof options.body !== "string"
        ? JSON.stringify(options.body)
        : options.body,
  });
  const contentType = response.headers.get("content-type") || "";
  const payload = contentType.includes("application/json")
    ? await response.json().catch(() => ({}))
    : {};
  if (!response.ok) {
    const error = new Error(
      payload.error || "The request could not be completed",
    );
    error.status = response.status;
    error.details = payload;
    throw error;
  }
  if (!contentType.includes("application/json"))
    throw new Error("The service returned an unexpected response");
  return payload;
}

export async function uploadLocalAsset(
  file,
  { ownerId, confidentiality = "RESTRICTED" } = {},
) {
  const headers = await authHeaders();
  const response = await fetch("/api/assets/upload-local", {
    method: "POST",
    headers: {
      ...headers,
      "content-type": file.type,
      "x-file-name": encodeURIComponent(file.name),
      "x-owner-id": ownerId,
      "x-confidentiality": confidentiality,
    },
    body: file,
  });
  const contentType = response.headers.get("content-type") || "";
  const payload = contentType.includes("application/json")
    ? await response.json().catch(() => ({}))
    : {};
  if (!response.ok) {
    const error = new Error(
      payload.error || "The local file could not be stored",
    );
    error.status = response.status;
    error.details = payload;
    throw error;
  }
  return payload;
}

export async function uploadUatContractAsset(
  file,
  { ownerId, confidentiality = "RESTRICTED" } = {},
) {
  const headers = await authHeaders();
  const response = await fetch("/api/assets/upload-uat-contract", {
    method: "POST",
    headers: {
      ...headers,
      "content-type": file.type,
      "x-file-name": encodeURIComponent(file.name),
      "x-owner-id": ownerId,
      "x-confidentiality": confidentiality,
    },
    body: file,
  });
  const contentType = response.headers.get("content-type") || "";
  const payload = contentType.includes("application/json")
    ? await response.json().catch(() => ({}))
    : {};
  if (!response.ok) {
    const error = new Error(
      payload.error || "The sample contract could not be stored",
    );
    error.status = response.status;
    error.details = payload;
    throw error;
  }
  return payload;
}

export async function uploadIssuedAsset(file, issued) {
  if (issued.storageProvider === "r2") {
    const response = await fetch(issued.uploadUrl, {
      method: "PUT",
      headers: { "content-type": file.type },
      body: file,
    });
    if (!response.ok)
      throw new Error(
        "The file could not be uploaded to private Cloudflare storage",
      );
    return issued.pathname;
  }
  const uploaded = await put(issued.pathname, file, {
    access: "private",
    token: issued.token,
  });
  return uploaded.pathname;
}

export async function downloadReportPdf(id, filename = "report.pdf") {
  const accessToken = accessTokenProvider ? await accessTokenProvider() : null;
  const response = await fetch(`/api/reports/${id}/export`, {
    headers: accessToken
      ? { authorization: `Bearer ${accessToken}` }
      : { "x-user-id": getSelectedUserId() },
  });
  if (!response.ok) {
    const payload = await response.json().catch(() => ({}));
    throw new Error(payload.error || "The report could not be downloaded");
  }
  const blob = await response.blob();
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
}

export async function openPrivateAsset(assetId) {
  const headers = await authHeaders();
  const response = await fetch(`/api/assets/${assetId}/download`, { headers });
  const contentType = response.headers.get("content-type") || "";
  if (contentType.includes("application/json")) {
    const payload = await response.json().catch(() => ({}));
    if (!response.ok)
      throw new Error(payload.error || "The private asset could not be opened");
    window.open(payload.data.url, "_blank", "noopener,noreferrer");
    return payload.data;
  }
  if (!response.ok) throw new Error("The private asset could not be opened");
  const url = URL.createObjectURL(await response.blob());
  window.open(url, "_blank", "noopener,noreferrer");
  return { url };
}

export const resources = {
  list: (resource, params = {}) => {
    const query = new URLSearchParams(
      Object.entries(params).filter(
        ([, value]) => value !== "" && value != null,
      ),
    );
    return api(`/${resource}${query.size ? `?${query}` : ""}`);
  },
  get: (resource, id) => api(`/${resource}/${id}`),
  create: (resource, body) => api(`/${resource}`, { method: "POST", body }),
  update: (resource, id, body) =>
    api(`/${resource}/${id}`, { method: "PATCH", body }),
  archive: (resource, id) => api(`/${resource}/${id}`, { method: "DELETE" }),
  action: (resource, id, action, body = {}) =>
    api(`/${resource}/${id}/actions/${action}`, { method: "POST", body }),
};
