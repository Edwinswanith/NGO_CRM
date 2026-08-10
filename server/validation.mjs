import { z } from "zod";

const dateish = z
  .union([z.string(), z.date()])
  .transform((value) => (value instanceof Date ? value : new Date(value)));
const optionalDate = dateish.nullish();
const id = z.string().trim().min(2).max(120);
const text = z.string().trim().min(1).max(300);

const planItemSchema = z
  .object({
    id: z.string().trim().min(2).max(120).optional(),
    name: text,
    kind: z.enum(["Workstream", "Deliverable", "Milestone"]),
    workstream: z.string().trim().min(1).max(160),
    ownerId: id,
    startDate: dateish,
    endDate: dateish,
    status: z.enum([
      "Planned",
      "In progress",
      "At risk",
      "Blocked",
      "Complete",
    ]),
    progress: z.number().min(0).max(100),
    dependencyIds: z.array(id).max(20).default([]),
    reportable: z.boolean().default(true),
  })
  .refine((item) => item.endDate >= item.startDate, {
    message: "End date cannot be before the start date",
    path: ["endDate"],
  });

const schemas = {
  organisations: z
    .object({
      name: text,
      legalName: z.string().trim().max(300).optional(),
      sector: text,
      stage: text,
      region: z.string().trim().max(120).optional(),
      city: z.string().trim().max(120).optional(),
      companyNumber: z.string().trim().max(40).optional(),
      website: z.string().trim().max(500).optional(),
      relationshipOwnerId: id,
      membershipStatus: z.string().optional(),
      relationshipHealth: z.string().optional(),
      description: z.string().trim().max(2000).optional(),
    })
    .passthrough(),
  projects: z
    .object({
      name: text,
      type: text,
      managerId: id,
      health: z.enum(["On track", "Watch", "At risk", "Blocked"]),
      status: text,
      priority: z.enum(["Low", "Medium", "High"]),
      progress: z.number().min(0).max(100).default(0),
      startDate: optionalDate,
      dueDate: optionalDate,
    })
    .passthrough(),
  tasks: z
    .object({
      title: text,
      type: text,
      ownerId: id,
      status: text,
      priority: z.enum(["Low", "Medium", "High"]),
      dueDate: optionalDate,
      description: z.string().trim().max(3000).optional(),
    })
    .passthrough(),
  memberships: z
    .object({
      organisationId: id,
      tier: text,
      status: text,
      startDate: dateish,
      renewalDate: dateish,
      relationshipOwnerId: id,
    })
    .passthrough(),
  events: z
    .object({
      projectId: id,
      name: text,
      type: text,
      ownerId: id,
      status: text,
      startDate: dateish,
      venue: text,
      capacity: z.number().int().nonnegative(),
    })
    .passthrough(),
  campaigns: z
    .object({
      name: text,
      ownerId: id,
      status: text,
      audience: text,
      consentRule: text,
      sendAt: optionalDate,
    })
    .passthrough(),
  outputs: z
    .object({
      code: text,
      name: text,
      organisationId: id,
      ownerId: id,
      status: text,
      quantity: z.number().nonnegative(),
      reportingPeriod: text,
    })
    .passthrough(),
  evidence: z
    .object({
      name: text,
      type: text,
      ownerId: id,
      source: text,
      confidentiality: text,
      status: text,
      uploadedAt: optionalDate,
    })
    .passthrough(),
  reports: z
    .object({
      name: text,
      type: text,
      ownerId: id,
      status: text,
      readiness: z.number().min(0).max(100),
      reportingPeriod: text,
      submissionDate: optionalDate,
    })
    .passthrough(),
  taxonomies: z
    .object({
      category: z.enum(["Sector", "Outcome", "Region"]),
      value: text,
      status: z.enum(["Active", "Inactive"]),
      ownerId: id,
    })
    .passthrough(),
  automations: z
    .object({
      name: text,
      ownerId: id,
      status: text,
      trigger: text,
      delayDays: z.number().int().nonnegative(),
    })
    .passthrough(),
};

const fallback = z.object({}).passthrough();

export function validateCreate(resource, input) {
  return (schemas[resource] ?? fallback).parse(input);
}

export function validatePatch(input) {
  return fallback.parse(input);
}

export function validatePlanItem(input) {
  return planItemSchema.parse(input);
}
