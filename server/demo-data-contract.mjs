import { resourceNames } from "./catalog.mjs";

export const demoDataContract = {
  users: {
    minimum: 5,
    every: ["_id", "name", "email", "role", "roleLabel", "initials", "seedTag"],
  },
  organisations: {
    minimum: 7,
    every: [
      "_id",
      "name",
      "legalName",
      "sector",
      "stage",
      "region",
      "city",
      "companyNumber",
      "website",
      "relationshipOwnerId",
      "primaryContact.name",
      "primaryContact.email",
      "primaryContact.role",
      "membershipStatus",
      "relationshipHealth",
      "description",
      "createdAt",
      "seedTag",
    ],
  },
  programmes: {
    minimum: 3,
    every: [
      "_id",
      "name",
      "sector",
      "ownerId",
      "status",
      "startDate",
      "endDate",
      "targets.organisations",
      "targets.outputs",
      "reportingPeriod",
      "progress",
      "seedTag",
    ],
  },
  programmeCases: {
    minimum: 3,
    every: [
      "_id",
      "organisationId",
      "programmeId",
      "ownerId",
      "stage",
      "health",
      "objectives",
      "supportPlan",
      "interventionCount",
      "projectIds",
      "openedAt",
      "seedTag",
    ],
    coverage: ["outputIds"],
  },
  projects: {
    minimum: 5,
    every: [
      "_id",
      "name",
      "type",
      "organisationId",
      "managerId",
      "sponsorId",
      "health",
      "status",
      "priority",
      "progress",
      "startDate",
      "dueDate",
      "nextMilestone",
      "nextMilestoneDate",
      "workstreams.name",
      "workstreams.progress",
      "planItems.id",
      "planItems.name",
      "planItems.kind",
      "planItems.workstream",
      "planItems.ownerId",
      "planItems.startDate",
      "planItems.endDate",
      "planItems.status",
      "planItems.progress",
      "planItems.dependencyIds",
      "planItems.reportable",
      "planHealth",
      "seedTag",
    ],
    coverage: [
      "programmeId",
      "caseId",
      "lastUpdate.summary",
      "lastUpdate.updatedAt",
      "lastUpdate.updatedBy",
      "planBaseline.version",
      "planBaseline.createdAt",
      "planBaseline.createdBy",
      "planBaseline.itemCount",
    ],
  },
  tasks: {
    minimum: 10,
    every: [
      "_id",
      "title",
      "type",
      "ownerId",
      "status",
      "priority",
      "dueDate",
      "description",
      "seedTag",
    ],
    coverage: [
      "projectId",
      "organisationId",
      "checklist.label",
      "checklist.done",
      "completedAt",
    ],
  },
  memberships: {
    minimum: 6,
    every: [
      "_id",
      "organisationId",
      "tier",
      "status",
      "startDate",
      "renewalDate",
      "relationshipOwnerId",
      "invoiceStatus",
      "benefitsUsed",
      "eventsAttended",
      "introductionsMade",
      "periods.startDate",
      "periods.tier",
      "seedTag",
    ],
    coverage: ["periods.endDate", "renewalNote", "renewedAt", "renewedBy"],
  },
  events: {
    minimum: 4,
    every: [
      "_id",
      "name",
      "type",
      "ownerId",
      "projectId",
      "status",
      "startDate",
      "venue",
      "capacity",
      "registrations",
      "attended",
      "campaignReach",
      "seedTag",
    ],
    coverage: ["programmeId"],
  },
  campaigns: {
    minimum: 3,
    every: [
      "_id",
      "name",
      "ownerId",
      "status",
      "audience",
      "reach",
      "opened",
      "clicked",
      "consentRule",
      "seedTag",
    ],
    coverage: ["eventId", "sendAt", "approvedAt", "approvedBy"],
  },
  introductions: {
    minimum: 3,
    every: [
      "_id",
      "organisationId",
      "fromContact",
      "toContact",
      "purpose",
      "ownerId",
      "status",
      "consent.from",
      "consent.to",
      "followUpDate",
      "seedTag",
    ],
  },
  outputs: {
    minimum: 4,
    every: [
      "_id",
      "code",
      "name",
      "organisationId",
      "projectId",
      "ownerId",
      "status",
      "quantity",
      "reportingPeriod",
      "seedTag",
    ],
    coverage: ["caseId", "programmeId", "evidenceIds", "achievedAt"],
  },
  evidence: {
    minimum: 4,
    every: [
      "_id",
      "name",
      "type",
      "ownerId",
      "source",
      "confidentiality",
      "status",
      "organisationId",
      "projectId",
      "uploadedAt",
      "version",
      "seedTag",
    ],
    coverage: ["outputId", "verifiedBy", "verifiedAt"],
  },
  reports: {
    minimum: 4,
    every: [
      "_id",
      "name",
      "type",
      "audience",
      "ownerId",
      "status",
      "readiness",
      "generationStage",
      "reportingPeriod",
      "submissionDate",
      "sections.id",
      "sections.name",
      "sections.ownerId",
      "sections.readiness",
      "sections.status",
      "sections.narrative",
      "sources",
      "version",
      "seedTag",
    ],
    coverage: [
      "programmeId",
      "projectId",
      "sections.blocker",
      "approvedAt",
      "approvedBy",
    ],
  },
  taxonomies: {
    minimum: 5,
    every: ["_id", "category", "value", "status", "ownerId", "seedTag"],
  },
  automations: {
    minimum: 4,
    every: [
      "_id",
      "name",
      "ownerId",
      "status",
      "trigger",
      "delayDays",
      "conditions",
      "actions",
      "lastRunAt",
      "successRate",
      "seedTag",
    ],
  },
  auditEvents: {
    minimum: 1,
    every: [
      "_id",
      "actorId",
      "action",
      "resource",
      "resourceId",
      "summary",
      "details.source",
      "details.collectionCount",
      "createdAt",
      "seedTag",
    ],
  },
};

const references = [
  ["organisations", "relationshipOwnerId", "users"],
  ["programmes", "ownerId", "users"],
  ["programmeCases", "organisationId", "organisations"],
  ["programmeCases", "programmeId", "programmes"],
  ["programmeCases", "ownerId", "users"],
  ["programmeCases", "outputIds", "outputs"],
  ["programmeCases", "projectIds", "projects"],
  ["projects", "organisationId", "organisations"],
  ["projects", "programmeId", "programmes"],
  ["projects", "caseId", "programmeCases"],
  ["projects", "managerId", "users"],
  ["projects", "sponsorId", "users"],
  ["projects", "lastUpdate.updatedBy", "users"],
  ["tasks", "ownerId", "users"],
  ["tasks", "projectId", "projects"],
  ["tasks", "organisationId", "organisations"],
  ["memberships", "organisationId", "organisations"],
  ["memberships", "relationshipOwnerId", "users"],
  ["memberships", "renewedBy", "users"],
  ["events", "ownerId", "users"],
  ["events", "projectId", "projects"],
  ["events", "programmeId", "programmes"],
  ["campaigns", "ownerId", "users"],
  ["campaigns", "eventId", "events"],
  ["campaigns", "approvedBy", "users"],
  ["introductions", "organisationId", "organisations"],
  ["introductions", "ownerId", "users"],
  ["outputs", "organisationId", "organisations"],
  ["outputs", "caseId", "programmeCases"],
  ["outputs", "programmeId", "programmes"],
  ["outputs", "projectId", "projects"],
  ["outputs", "ownerId", "users"],
  ["outputs", "evidenceIds", "evidence"],
  ["evidence", "ownerId", "users"],
  ["evidence", "outputId", "outputs"],
  ["evidence", "organisationId", "organisations"],
  ["evidence", "projectId", "projects"],
  ["evidence", "verifiedBy", "users"],
  ["reports", "ownerId", "users"],
  ["reports", "programmeId", "programmes"],
  ["reports", "projectId", "projects"],
  ["reports", "approvedBy", "users"],
  ["taxonomies", "ownerId", "users"],
  ["automations", "ownerId", "users"],
  ["auditEvents", "actorId", "users"],
];

function valuesAtPath(value, segments) {
  if (Array.isArray(value))
    return value.flatMap((item) => valuesAtPath(item, segments));
  if (!segments.length) return [value];
  if (value == null || typeof value !== "object") return [];
  const [segment, ...rest] = segments;
  return valuesAtPath(value[segment], rest);
}

function fieldValues(records, path) {
  const segments = path.split(".");
  return records.flatMap((record) => valuesAtPath(record, segments));
}

function populated(value) {
  if (value == null) return false;
  if (typeof value === "string") return value.trim().length > 0;
  if (Array.isArray(value)) return value.length > 0;
  if (value instanceof Date) return !Number.isNaN(value.valueOf());
  return true;
}

export function inspectDemoData(collections) {
  const errors = [];
  const expectedResources = new Set(resourceNames);
  const suppliedResources = new Set(Object.keys(collections));

  for (const resource of expectedResources) {
    if (!suppliedResources.has(resource))
      errors.push(`${resource}: collection is missing`);
  }

  const allIds = new Set();
  for (const [resource, contract] of Object.entries(demoDataContract)) {
    const records = collections[resource] ?? [];
    if (records.length < contract.minimum)
      errors.push(
        `${resource}: expected at least ${contract.minimum} records, found ${records.length}`,
      );

    for (const record of records) {
      if (allIds.has(record._id))
        errors.push(`duplicate record id: ${record._id}`);
      if (record._id) allIds.add(record._id);
      for (const path of contract.every) {
        if (!fieldValues([record], path).some(populated))
          errors.push(
            `${resource}/${record._id ?? "unknown"}: ${path} is empty`,
          );
      }
    }

    for (const path of contract.coverage ?? []) {
      if (!fieldValues(records, path).some(populated))
        errors.push(`${resource}: no demonstration value for ${path}`);
    }
  }

  for (const [source, path, target] of references) {
    const targetIds = new Set(
      (collections[target] ?? []).map((item) => item._id),
    );
    for (const record of collections[source] ?? []) {
      for (const value of fieldValues([record], path).filter(populated)) {
        if (!targetIds.has(value))
          errors.push(
            `${source}/${record._id}: ${path} references missing ${target} id ${value}`,
          );
      }
    }
  }

  const roles = new Set((collections.users ?? []).map((item) => item.role));
  if (roles.size < 5)
    errors.push(
      `users: expected five distinct client-test personas, found ${roles.size}`,
    );

  const sectors = new Set(
    (collections.organisations ?? []).map((item) => item.sector),
  );
  if (sectors.size < 6)
    errors.push(
      `organisations: expected at least six sectors, found ${sectors.size}`,
    );

  return {
    errors,
    summary: Object.fromEntries(
      Object.entries(collections).map(([name, records]) => [
        name,
        records.length,
      ]),
    ),
    personas: roles.size,
    sectors: sectors.size,
  };
}
