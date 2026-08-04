export const reportTemplates = {
  Funder: {
    label: "Funder progress report",
    description:
      "Delivery, outcomes, evidence and learning against an agreed programme plan.",
    audience: "Funding partner",
    scopeType: "programme",
    sections: [
      "Executive summary",
      "Delivery against plan",
      "Outputs achieved",
      "Case studies",
      "Financial summary",
    ],
  },
  Project: {
    label: "Project status report",
    description:
      "A concise delivery update covering milestones, risks, outputs and next actions.",
    audience: "Project stakeholders",
    scopeType: "project",
    sections: [
      "Project overview",
      "Delivery progress",
      "Milestones and risks",
      "Outputs and evidence",
      "Next period plan",
    ],
  },
  Membership: {
    label: "Membership impact report",
    description:
      "Member engagement, benefits, introductions, outcomes and renewal outlook.",
    audience: "Membership leadership",
    scopeType: "membership",
    sections: [
      "Membership overview",
      "Engagement and benefits",
      "Events and introductions",
      "Member outcomes",
      "Renewal outlook",
    ],
  },
  Board: {
    label: "Board impact summary",
    description:
      "Portfolio-level performance, risks, decisions and next-quarter priorities.",
    audience: "Board and trustees",
    scopeType: "portfolio",
    sections: [
      "Portfolio highlights",
      "Programme performance",
      "Membership and network",
      "Risks and decisions",
      "Next quarter priorities",
    ],
  },
  Impact: {
    label: "Impact report",
    description:
      "Outcomes, reach, evidence, case studies and organisational learning.",
    audience: "Partners and stakeholders",
    scopeType: "programme",
    sections: [
      "Impact summary",
      "People and organisations reached",
      "Outcomes achieved",
      "Case studies",
      "Evidence and learning",
    ],
  },
};

export function sectionId(name, index = 0) {
  const slug = String(name)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/(^-|-$)/g, "");
  return `section-${slug || index + 1}`;
}

export function createReportSections(type, ownerId, sourceCount = 0) {
  const template = reportTemplates[type] || reportTemplates.Impact;
  return template.sections.map((name, index) => ({
    id: sectionId(name, index),
    name,
    ownerId,
    readiness: sourceCount ? 45 : 20,
    status: sourceCount ? "Ready to draft" : "Needs sources",
    blocker: !sourceCount && index === 0 ? "No source records linked" : null,
    narrative: "",
    generated: false,
  }));
}

export function reportStage(report) {
  if (["Approved", "Submitted"].includes(report.status)) return 4;
  if (report.generatedAt || report.sections?.some((item) => item.narrative))
    return 3;
  if (report.sources?.length) return 2;
  if (report.scopeId || report.programmeId || report.projectId) return 1;
  return 0;
}

export function reportQualityChecks(report, sourceRecords = []) {
  const sections = report.sections || [];
  const hasScope = Boolean(
    report.scopeId ||
    report.programmeId ||
    report.projectId ||
    ["Board", "Impact"].includes(report.type),
  );
  const verifiedEvidence = sourceRecords.filter(
    (item) => item.type === "Evidence" && item.status === "Verified",
  ).length;
  const namedOwners = sections.filter((item) => item.ownerId).length;
  const drafted = sections.filter(
    (item) => String(item.narrative || "").trim().length >= 40,
  ).length;
  const blockers = sections.filter((item) => item.blocker).length;

  return [
    {
      id: "scope",
      label: "Reporting scope connected",
      detail: hasScope
        ? "The report is tied to a controlled CRM scope."
        : "Choose a programme, project or membership scope.",
      status: hasScope ? "Ready" : "Blocked",
      tab: "setup",
    },
    {
      id: "sources",
      label: "Source data collected",
      detail: `${report.sources?.length || 0} CRM records are included in the draft.`,
      status:
        (report.sources?.length || 0) >= 2
          ? "Ready"
          : report.sources?.length
            ? "Warning"
            : "Blocked",
      tab: "sources",
    },
    {
      id: "evidence",
      label: "Verified evidence included",
      detail: verifiedEvidence
        ? `${verifiedEvidence} verified evidence record${verifiedEvidence === 1 ? "" : "s"} linked.`
        : "No verified evidence is currently linked.",
      status: verifiedEvidence ? "Ready" : "Warning",
      tab: "sources",
    },
    {
      id: "owners",
      label: "Every section has an owner",
      detail: `${namedOwners} of ${sections.length} sections have named accountability.`,
      status:
        sections.length > 0 && namedOwners === sections.length
          ? "Ready"
          : "Blocked",
      tab: "draft",
    },
    {
      id: "draft",
      label: "Narrative sections drafted",
      detail: `${drafted} of ${sections.length} sections contain reviewable narrative.`,
      status:
        sections.length > 0 && drafted === sections.length
          ? "Ready"
          : drafted
            ? "Warning"
            : "Blocked",
      tab: "draft",
    },
    {
      id: "blockers",
      label: "Readiness blockers resolved",
      detail: blockers
        ? `${blockers} blocker${blockers === 1 ? "" : "s"} require a named resolution.`
        : "No unresolved readiness blockers remain.",
      status: blockers ? "Blocked" : "Ready",
      tab: "review",
    },
  ];
}
