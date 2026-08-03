const writeGrants = {
  programme_manager: ["*"],
  membership_manager: [
    "organisations",
    "memberships",
    "tasks",
    "introductions",
  ],
  impact_officer: ["outputs", "evidence", "reports", "tasks"],
  platform_admin: ["*"],
  events_manager: [
    "events",
    "campaigns",
    "tasks",
    "organisations",
    "introductions",
  ],
};

export function canWrite(user, resource) {
  const grants = writeGrants[user?.role] || [];
  return grants.includes("*") || grants.includes(resource);
}
