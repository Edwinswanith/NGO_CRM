import { PublicClientApplication } from "@azure/msal-browser";

const clientId = import.meta.env.VITE_ENTRA_CLIENT_ID;
const tenantId = import.meta.env.VITE_ENTRA_TENANT_ID;
const apiScope = import.meta.env.VITE_ENTRA_API_SCOPE;

export const entraConfigured = Boolean(clientId && tenantId && apiScope);

let instance = null;

export async function initialiseAuthentication() {
  if (!entraConfigured) return null;
  instance = new PublicClientApplication({
    auth: {
      clientId,
      authority: `https://login.microsoftonline.com/${tenantId}`,
      redirectUri: window.location.origin,
      postLogoutRedirectUri: window.location.origin,
    },
    cache: { cacheLocation: "sessionStorage" },
  });
  await instance.initialize();
  const redirect = await instance.handleRedirectPromise();
  if (redirect?.account) instance.setActiveAccount(redirect.account);
  if (!instance.getActiveAccount()) {
    instance.setActiveAccount(instance.getAllAccounts()[0] || null);
  }
  return instance;
}

export async function getAccessToken() {
  if (!instance) return null;
  const account = instance.getActiveAccount() || instance.getAllAccounts()[0];
  if (!account) return null;
  const response = await instance.acquireTokenSilent({
    account,
    scopes: [apiScope],
  });
  return response.accessToken;
}

export async function loginWithMicrosoft() {
  if (!instance) await initialiseAuthentication();
  return instance.loginRedirect({ scopes: [apiScope, "openid", "profile"] });
}

export async function logoutFromMicrosoft() {
  if (!instance) return;
  await instance.logoutRedirect({ account: instance.getActiveAccount() });
}
