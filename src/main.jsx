import React from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App.jsx";
import { MsalProvider } from "@azure/msal-react";
import { getAccessToken, initialiseAuthentication } from "./lib/auth-client.js";
import { setAccessTokenProvider } from "./lib/api.js";
import "@fontsource/inter/400.css";
import "@fontsource/inter/500.css";
import "@fontsource/inter/600.css";
import "@fontsource/inter/700.css";
import "./styles.css";

async function bootstrap() {
  const auth = await initialiseAuthentication();
  setAccessTokenProvider(getAccessToken);
  createRoot(document.getElementById("root")).render(
    <React.StrictMode>
      {auth ? (
        <MsalProvider instance={auth}>
          <App />
        </MsalProvider>
      ) : (
        <App />
      )}
    </React.StrictMode>,
  );
}

bootstrap();
