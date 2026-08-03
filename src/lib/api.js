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
