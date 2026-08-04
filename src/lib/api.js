const selectedUserKey = "connected-growth-selected-user";

export function getSelectedUserId() {
  return localStorage.getItem(selectedUserKey) || "usr-maya";
}

export function setSelectedUserId(userId) {
  localStorage.setItem(selectedUserKey, userId);
}

export async function api(path, options = {}) {
  const response = await fetch(`/api${path}`, {
    ...options,
    headers: {
      "content-type": "application/json",
      "x-user-id": getSelectedUserId(),
      ...(options.headers || {}),
    },
    body:
      options.body && typeof options.body !== "string"
        ? JSON.stringify(options.body)
        : options.body,
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok)
    throw new Error(payload.error || "The request could not be completed");
  return payload;
}

export async function downloadReportPdf(id, filename = "report.pdf") {
  const response = await fetch(`/api/reports/${id}/export`, {
    headers: { "x-user-id": getSelectedUserId() },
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
