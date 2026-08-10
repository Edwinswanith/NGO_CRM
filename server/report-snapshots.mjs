export function buildReportSnapshot(input) {
  const asOf = new Date(input.asOf);
  const delivered = input.events.filter(
    (item) =>
      item.status === "VERIFIED_COMPLETE" &&
      (!item.startDate || new Date(item.startDate) <= asOf),
  );
  const upcoming = input.events.filter(
    (item) =>
      ["SCHEDULED", "REGISTRATION_OPEN"].includes(item.status) &&
      new Date(item.startDate) > asOf,
  );
  const eventById = new Map(input.events.map((event) => [event._id, event]));
  const asOfAttendance = input.attendance.filter((record) => {
    const event = eventById.get(record.eventId);
    return !event?.startDate || new Date(event.startDate) <= asOf;
  });
  const attendance = asOfAttendance.reduce(
    (total, record) => total + (Number(record.attended) || 0),
    0,
  );
  const verifiedOutputs = input.outputs.filter(
    (item) => item.status === "Verified",
  );
  const verifiedEvidence = input.evidence.filter(
    (item) => item.status === "Verified",
  );
  const approvedFinance = input.finance.filter(
    (item) => item.status === "Approved",
  );
  const deliveryItems = input.planItems.filter(
    (item) => item.kind !== "Milestone",
  );
  const planProgress = deliveryItems.length
    ? Math.round(
        deliveryItems.reduce(
          (total, item) => total + (Number(item.progress) || 0),
          0,
        ) / deliveryItems.length,
      )
    : Number(input.project.progress) || 0;
  const baselineItems = new Map(
    (input.baseline?.items || []).map((item) => [item._id || item.id, item]),
  );
  const baselineVarianceDays = input.planItems.reduce((largest, item) => {
    const baseline = baselineItems.get(item._id || item.id);
    if (!baseline?.endDate || !item.endDate) return largest;
    const days = Math.round(
      (new Date(item.endDate) - new Date(baseline.endDate)) / 86_400_000,
    );
    return Math.max(largest, days);
  }, 0);
  const openRisks = input.planItems.filter((item) =>
    ["At risk", "Blocked"].includes(item.status),
  );
  const completedObligations = input.obligations.filter((item) =>
    ["Complete", "Verified"].includes(item.status),
  );
  const facts = [
    {
      key: "project.progress",
      label: "Project progress",
      value: Number(input.project.progress) || 0,
      unit: "percent",
      sourceRecordIds: [input.project._id],
      verified: true,
    },
    {
      key: "plan.progress",
      label: "Gantt delivery progress",
      value: planProgress,
      unit: "percent",
      sourceRecordIds: deliveryItems.length
        ? deliveryItems.map((item) => item._id || item.id)
        : [input.project._id],
      verified: true,
    },
    {
      key: "plan.baselineVarianceDays",
      label: "Largest baseline delay",
      value: baselineVarianceDays,
      unit: "days",
      sourceRecordIds: input.baseline?._id
        ? [
            input.baseline._id,
            ...input.planItems.map((item) => item._id || item.id),
          ]
        : [input.project._id],
      verified: true,
    },
    {
      key: "risks.open",
      label: "Open schedule risks",
      value: openRisks.length,
      unit: "items",
      sourceRecordIds: openRisks.length
        ? openRisks.map((item) => item._id || item.id)
        : [input.project._id],
      verified: true,
    },
    {
      key: "obligations.completed",
      label: "Contract obligations completed",
      value: completedObligations.length,
      unit: "obligations",
      sourceRecordIds: input.obligations.length
        ? input.obligations.map((item) => item._id)
        : [input.project._id],
      verified: true,
    },
    {
      key: "events.delivered",
      label: "Events delivered",
      value: delivered.length,
      unit: "events",
      sourceRecordIds: delivered.length
        ? delivered.map((event) => event._id)
        : input.obligations
              .filter((item) => item.type === "EVENT")
              .map((item) => item._id).length
          ? input.obligations
              .filter((item) => item.type === "EVENT")
              .map((item) => item._id)
          : [input.project._id],
      verified: true,
    },
    {
      key: "events.upcoming",
      label: "Upcoming events",
      value: upcoming.length,
      unit: "events",
      sourceRecordIds: upcoming.length
        ? upcoming.map((event) => event._id)
        : [input.project._id],
      verified: true,
    },
    {
      key: "attendance.total",
      label: "Participants attended",
      value: attendance,
      unit: "participants",
      sourceRecordIds: asOfAttendance.length
        ? asOfAttendance.map((item) => item._id || item.eventId)
        : [input.project._id],
      verified: true,
    },
    {
      key: "outputs.verified",
      label: "Verified outputs",
      value: verifiedOutputs.length,
      unit: "outputs",
      sourceRecordIds: verifiedOutputs.length
        ? verifiedOutputs.map((item) => item._id)
        : [input.project._id],
      verified: true,
    },
    {
      key: "evidence.verified",
      label: "Verified evidence",
      value: verifiedEvidence.length,
      unit: "items",
      sourceRecordIds: verifiedEvidence.length
        ? verifiedEvidence.map((item) => item._id)
        : [input.project._id],
      verified: true,
    },
  ];
  if (approvedFinance.length) {
    const budget = approvedFinance.reduce(
      (total, item) => total + (Number(item.budget) || 0),
      0,
    );
    const actual = approvedFinance.reduce(
      (total, item) => total + (Number(item.actual) || 0),
      0,
    );
    facts.push({
      key: "finance.actual",
      label: "Approved expenditure",
      value: actual,
      unit: "GBP",
      sourceRecordIds: approvedFinance.map((item) => item._id),
      verified: true,
    });
    facts.push({
      key: "finance.variance",
      label: "Approved budget variance",
      value: budget - actual,
      unit: "GBP",
      sourceRecordIds: approvedFinance.map((item) => item._id),
      verified: true,
    });
  }
  return {
    _id: `snapshot-${input.report._id}-v${Number(input.report.version || 1)}`,
    reportId: input.report._id,
    projectId: input.project._id,
    reportingPeriod: input.report.reportingPeriod,
    audience: input.report.audience,
    asOf: new Date(input.asOf),
    createdAt: new Date(),
    immutable: true,
    facts,
    sourceVersions: facts.flatMap((fact) =>
      fact.sourceRecordIds.map((recordId) => ({ recordId, version: 1 })),
    ),
  };
}
