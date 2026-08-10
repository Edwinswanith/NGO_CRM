export async function ensureOutreachIndexes(db) {
  await Promise.all([
    db
      .collection("projectCompanies")
      .createIndex(
        { projectId: 1, organisationId: 1, archived: 1 },
        { unique: true },
      ),
    db
      .collection("projectCompanies")
      .createIndex({ projectId: 1, stage: 1, ownerId: 1, updatedAt: -1 }),
    db
      .collection("projectContacts")
      .createIndex({ projectCompanyId: 1, isPrimary: -1, createdAt: 1 }),
    db
      .collection("projectContacts")
      .createIndex({ organisationId: 1, email: 1 }, { sparse: true }),
    db
      .collection("projectInteractions")
      .createIndex({ projectCompanyId: 1, occurredAt: -1 }),
    db
      .collection("supportActivities")
      .createIndex({ projectCompanyId: 1, occurredAt: -1, reportable: 1 }),
    db
      .collection("outreachImportJobs")
      .createIndex({ projectId: 1, createdAt: -1 }),
    db
      .collection("outreachImportJobs")
      .createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 }),
  ]);
}
