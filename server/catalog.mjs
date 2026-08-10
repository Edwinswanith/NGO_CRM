export const resourceCatalog = {
  users: { label: "Users" },
  organisations: { label: "Organisations" },
  programmes: { label: "Programmes" },
  programmeCases: { label: "Programme cases" },
  projects: { label: "Projects" },
  tasks: { label: "Tasks" },
  memberships: { label: "Memberships" },
  events: { label: "Events" },
  campaigns: { label: "Campaigns" },
  introductions: { label: "Introductions" },
  outputs: { label: "Outputs" },
  evidence: { label: "Evidence" },
  reports: { label: "Reports" },
  taxonomies: { label: "Taxonomies" },
  automations: { label: "Automations" },
  auditEvents: { label: "Audit events", readOnly: true },
};

export const resourceNames = Object.keys(resourceCatalog);

export const rolePermissions = {
  programme_manager: ["*"],
  membership_manager: [
    "read:*",
    "write:organisations",
    "write:memberships",
    "write:tasks",
    "write:introductions",
  ],
  impact_officer: [
    "read:*",
    "write:outputs",
    "write:evidence",
    "write:reports",
    "write:tasks",
  ],
  platform_admin: ["*"],
  events_manager: [
    "read:*",
    "write:events",
    "write:campaigns",
    "write:tasks",
    "write:organisations",
    "write:introductions",
  ],
};

export const roleActionPermissions = {
  programme_manager: [
    "contract.upload",
    "contract.reviewOperational",
    "contract.retry",
    "project.manageOutreach",
    "event.manageAttendance",
    "report.generate",
    "report.approve",
  ],
  membership_manager: ["project.manageOutreach"],
  impact_officer: [
    "contract.reviewImpact",
    "asset.verify",
    "report.generate",
    "report.verify",
    "finance.approve",
  ],
  platform_admin: ["*"],
  events_manager: [
    "event.manageAttendance",
    "report.generate",
    "project.manageOutreach",
  ],
};

export function can(role, action, resource) {
  const grants = rolePermissions[role] ?? [];
  return (
    grants.includes("*") ||
    grants.includes(`${action}:*`) ||
    grants.includes(`${action}:${resource}`)
  );
}

export function canAction(role, action) {
  const grants = roleActionPermissions[role] ?? [];
  return grants.includes("*") || grants.includes(action);
}
