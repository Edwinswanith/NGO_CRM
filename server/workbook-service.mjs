function sum(records, key) {
  return records.reduce(
    (total, record) => total + (Number(record[key]) || 0),
    0,
  );
}

export function buildWorkbookProjection(input) {
  const eventObligations = input.obligations.filter(
    (item) => item.type === "EVENT",
  );
  const deliveredEvents = input.events.filter(
    (item) => item.status === "VERIFIED_COMPLETE",
  );
  const approvedFinance = input.finance.filter(
    (item) => item.status === "Approved",
  );
  const commitments = input.commitments || [];
  const jobs = (input.outputs || []).filter((item) =>
    /job|employment/i.test(
      `${item.code || ""} ${item.name || ""} ${item.type || ""}`,
    ),
  );
  const risks = [
    ...(input.project.health && input.project.health !== "On track"
      ? [
          {
            _id: `risk-${input.project._id}`,
            name: `${input.project.health} project health`,
            status: input.project.health,
            ownerId: input.project.managerId,
            sourceRecordId: input.project._id,
          },
        ]
      : []),
    ...(input.planItems || [])
      .filter((item) => ["At risk", "Blocked"].includes(item.status))
      .map((item) => ({
        _id: `risk-${item._id || item.id}`,
        name: item.name,
        status: item.status,
        ownerId: item.ownerId,
        dueDate: item.endDate,
        sourceRecordId: item._id || item.id,
      })),
  ];
  const summary = {
    projectProgress: Number(input.project.progress) || 0,
    eventsTarget: eventObligations.reduce(
      (total, item) => total + (Number(item.target?.value) || 0),
      0,
    ),
    eventsDelivered: deliveredEvents.length,
    eventsScheduled: input.events.filter((item) => item.status === "SCHEDULED")
      .length,
    attended: sum(input.attendance, "attended"),
    registrations: sum(input.attendance, "registrations"),
    participantTarget: commitments.reduce(
      (total, item) => total + (Number(item.participantTarget) || 0),
      0,
    ),
    verifiedOutputs: input.outputs.filter((item) => item.status === "Verified")
      .length,
    verifiedEvidence: input.evidence.filter(
      (item) => item.status === "Verified",
    ).length,
    approvedBudget: sum(approvedFinance, "budget"),
    approvedActual: sum(approvedFinance, "actual"),
  };
  return {
    projectId: input.project._id,
    generatedAt: new Date(),
    summary,
    sheets: [
      { id: "summary", name: "Project Summary", rows: [summary] },
      {
        id: "obligations",
        name: "Contract Obligations",
        rows: input.obligations,
      },
      { id: "plan", name: "Plan and Milestones", rows: input.planItems },
      {
        id: "targets",
        name: "Targets",
        rows: input.targetProfile || [],
      },
      {
        id: "controls",
        name: "PM Controls",
        rows: input.contractControls || [],
      },
      { id: "events", name: "Events", rows: input.events },
      { id: "attendance", name: "Event Attendance", rows: input.attendance },
      { id: "enterprises", name: "Enterprises", rows: input.enterprises || [] },
      { id: "jobs", name: "Jobs", rows: jobs },
      { id: "outputs", name: "Outputs and Outcomes", rows: input.outputs },
      { id: "risks", name: "Risks", rows: risks },
      { id: "evidence", name: "Evidence Register", rows: input.evidence },
      { id: "finance", name: "Finance Summary", rows: input.finance },
      { id: "performance", name: "Performance Summary", rows: [summary] },
    ],
  };
}
