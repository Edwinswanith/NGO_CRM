const sourceCollections = [
  ["outputs", "Output"],
  ["evidence", "Evidence"],
  ["projects", "Project"],
  ["programmes", "Programme"],
  ["programmeCases", "Programme case"],
  ["memberships", "Membership"],
  ["events", "Event"],
  ["organisations", "Organisation"],
];

const readableName = (record) =>
  record?.name || record?.title || record?.code || record?._id || "CRM record";

const sectionIdentifier = (section, index) =>
  section.id ||
  `section-${String(section.name || index + 1)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/(^-|-$)/g, "")}`;

export async function resolveReportSources(db, ids = []) {
  const uniqueIds = [...new Set(ids.filter(Boolean))];
  if (!uniqueIds.length) return [];
  const groups = await Promise.all(
    sourceCollections.map(async ([collection, type]) => {
      const records = await db
        .collection(collection)
        .find({ _id: { $in: uniqueIds }, archived: { $ne: true } })
        .toArray();
      return records.map((record) => ({
        ...record,
        sourceType: type,
        sourceCollection: collection,
      }));
    }),
  );
  const byId = new Map(groups.flat().map((record) => [record._id, record]));
  return uniqueIds.map((id) => byId.get(id)).filter(Boolean);
}

export function calculateReportReadiness(report) {
  const sections = report.sections || [];
  if (!sections.length) return 0;
  const sourcesScore = Math.min(25, (report.sources?.length || 0) * 6.25);
  const drafted = sections.filter(
    (section) => String(section.narrative || "").trim().length >= 40,
  ).length;
  const narrativeScore = (drafted / sections.length) * 35;
  const owners = sections.filter((section) => section.ownerId).length;
  const ownerScore = (owners / sections.length) * 15;
  const clearSections = sections.filter((section) => !section.blocker).length;
  const blockerScore = (clearSections / sections.length) * 15;
  const reviewed = sections.filter((section) =>
    ["In review", "Approved"].includes(section.status),
  ).length;
  const reviewScore = (reviewed / sections.length) * 10;
  return Math.max(
    0,
    Math.min(
      100,
      Math.round(
        sourcesScore + narrativeScore + ownerScore + blockerScore + reviewScore,
      ),
    ),
  );
}

function describeSources(sources) {
  const names = sources.slice(0, 3).map(readableName);
  if (!names.length) return "the currently connected CRM records";
  if (names.length === 1) return names[0];
  if (names.length === 2) return `${names[0]} and ${names[1]}`;
  return `${names[0]}, ${names[1]} and ${names[2]}`;
}

function generatedNarrative(section, report, sources) {
  const sectionName = String(section.name || "Report section");
  const key = sectionName.toLowerCase();
  const period = report.reportingPeriod || "the reporting period";
  const sourceSummary = describeSources(sources);
  const outputs = sources.filter((item) => item.sourceType === "Output");
  const evidence = sources.filter((item) => item.sourceType === "Evidence");
  const verifiedEvidence = evidence.filter(
    (item) => item.status === "Verified",
  );
  const memberships = sources.filter(
    (item) => item.sourceType === "Membership",
  );
  const events = sources.filter((item) => item.sourceType === "Event");
  const projects = sources.filter((item) => item.sourceType === "Project");
  const planItems = projects.flatMap((project) => project.planItems || []);
  const planAttention = planItems.filter((item) =>
    ["At risk", "Blocked"].includes(item.status),
  );
  const planDependencies = planItems.reduce(
    (total, item) => total + (item.dependencyIds?.length || 0),
    0,
  );
  const planMilestones = planItems.filter((item) => item.kind === "Milestone");

  if (key.includes("executive") || key.includes("impact summary")) {
    return `During ${period}, ${report.name} draws on ${sources.length} controlled CRM source${sources.length === 1 ? "" : "s"}, including ${sourceSummary}. The available record shows ${outputs.length} recorded output${outputs.length === 1 ? "" : "s"} and ${verifiedEvidence.length} verified evidence item${verifiedEvidence.length === 1 ? "" : "s"}. This assisted draft should be checked by the named section owner before approval.`;
  }
  if (
    key.includes("delivery") ||
    key.includes("progress") ||
    key.includes("programme performance")
  ) {
    return `Delivery for ${period} is evidenced through ${projects.length || "the linked"} project record${projects.length === 1 ? "" : "s"} and the connected sources ${sourceSummary}. The linked Gantt plan contains ${planItems.length} schedule items, ${planMilestones.length} milestones and ${planDependencies} recorded dependencies; ${planAttention.length} items currently require schedule attention. Progress should be read alongside the open readiness checks so that overdue milestones, dependencies and changes to plan remain visible to reviewers.`;
  }
  if (key.includes("output") || key.includes("outcome")) {
    const quantity = outputs.reduce(
      (sum, item) => sum + (Number(item.quantity) || 0),
      0,
    );
    return `${outputs.length} output achievement${outputs.length === 1 ? " is" : "s are"} linked for ${period}${quantity ? `, representing a recorded quantity of ${quantity}` : ""}. ${verifiedEvidence.length} supporting evidence item${verifiedEvidence.length === 1 ? " has" : "s have"} completed verification. Unverified records remain provisional and must not be presented as confirmed impact.`;
  }
  if (key.includes("case stud")) {
    return `The case-study section is grounded in ${sourceSummary}. Before publication, the section owner must confirm consent, remove unnecessary personal information and verify that each outcome is supported by a linked source record.`;
  }
  if (key.includes("financial")) {
    return `Financial figures are not inferred from delivery activity. The named owner should add the approved finance-system totals for ${period}, record the source and confirm that the figures reconcile with the funder or board reporting basis before this section is approved.`;
  }
  if (
    key.includes("membership") ||
    key.includes("engagement") ||
    key.includes("renewal")
  ) {
    return `${memberships.length} membership record${memberships.length === 1 ? " is" : "s are"} connected to this report, alongside ${events.length} event record${events.length === 1 ? "" : "s"}. The narrative should distinguish recorded benefits and introductions from intended activity, and should flag any renewal or relationship risk requiring follow-up.`;
  }
  if (key.includes("event") || key.includes("introduction")) {
    return `${events.length} event record${events.length === 1 ? "" : "s"} and the connected CRM sources ${sourceSummary} inform this section. Attendance, follow-up and introduction outcomes should only be treated as complete where the underlying record has a named owner and an evidenced status.`;
  }
  if (key.includes("risk") || key.includes("learning")) {
    return `The current evidence base includes ${evidence.length} evidence item${evidence.length === 1 ? "" : "s"}, of which ${verifiedEvidence.length} ${verifiedEvidence.length === 1 ? "is" : "are"} verified. Reviewers should use the readiness gate to distinguish confirmed learning from gaps that still require contributor input or a documented resolution.`;
  }
  if (key.includes("next") || key.includes("priorit")) {
    return `The next reporting period should prioritise unresolved readiness actions, completion of source verification and follow-up against ${sourceSummary}. Each action should retain a named owner and due date so that progress can be measured in the next report version.`;
  }
  return `${sectionName} for ${period} has been prepared from ${sourceSummary}. This is an assisted draft, not an approved statement. The named owner must confirm accuracy, context and evidence before the report moves to approval.`;
}

export function generateReportSections(report, sources, actorId) {
  return (report.sections || []).map((section, index) => ({
    ...section,
    id: sectionIdentifier(section, index),
    narrative:
      String(section.narrative || "").trim() ||
      generatedNarrative(section, report, sources),
    generated: !String(section.narrative || "").trim(),
    generatedAt: new Date(),
    generatedBy: actorId,
    readiness: section.blocker ? Math.max(section.readiness || 0, 75) : 90,
    status: section.blocker ? "Blocked" : "Draft ready",
  }));
}

export function normaliseDraftSections(sections = [], existing = []) {
  const existingById = new Map(
    existing.map((section, index) => [
      sectionIdentifier(section, index),
      section,
    ]),
  );
  return sections.map((section, index) => {
    const id = sectionIdentifier(section, index);
    const previous = existingById.get(id) || {};
    const narrative = String(section.narrative || "").trim();
    return {
      ...previous,
      id,
      name: String(
        section.name || previous.name || `Section ${index + 1}`,
      ).trim(),
      ownerId: section.ownerId || previous.ownerId,
      narrative,
      status: previous.blocker
        ? "Blocked"
        : narrative.length >= 40
          ? "In review"
          : "Needs input",
      readiness: previous.blocker
        ? Math.max(previous.readiness || 0, 70)
        : narrative.length >= 40
          ? 95
          : 55,
    };
  });
}

export function canApproveReport(report) {
  const sections = report.sections || [];
  if (!report.sources?.length)
    return "Link at least one source record before approval";
  if (!sections.length) return "Add report sections before approval";
  if (sections.some((section) => !section.ownerId))
    return "Assign a named owner to every report section";
  if (sections.some((section) => section.blocker))
    return "Resolve all report readiness blockers before approval";
  if (
    sections.some(
      (section) => String(section.narrative || "").trim().length < 40,
    )
  )
    return "Complete every narrative section before approval";
  return null;
}

export function sourceDisplayName(record) {
  return readableName(record);
}
