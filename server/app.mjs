import express from "express";
import { createApiRouter } from "./api.mjs";

export function createApplication(db) {
  const app = express();
  app.disable("x-powered-by");
  app.use(express.json({ limit: "2mb" }));
  app.use("/api", createApiRouter(db));
  app.use((error, _req, res, _next) => {
    const status =
      error?.type === "entity.too.large"
        ? 413
        : error?.name === "AuthenticationError"
          ? error.status || 401
          : error?.name === "ZodError"
            ? 400
            : error?.code === 11000
              ? 409
              : 500;
    const validationIssue = error?.issues?.[0];
    const validationPath = validationIssue?.path?.length
      ? `${validationIssue.path.join(".")}: `
      : "";
    const message =
      status === 413
        ? "The uploaded file exceeds the allowed size"
        : error?.name === "AuthenticationError"
          ? error.message
          : status === 400
            ? `${validationPath}${validationIssue?.message || ""}`.trim() ||
              "The submitted information is not valid"
            : status === 409
              ? "A record with these unique details already exists"
              : "The service could not complete the request";
    if (status === 500)
      console.error("Application error", {
        name: error?.name,
        message: error?.message,
      });
    res
      .status(status)
      .json({ error: message, issues: error?.issues ?? undefined });
  });
  return app;
}
