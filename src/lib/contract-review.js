export function hasExtractedFinanceTerms(finance) {
  return [
    finance?.contractValue,
    finance?.approvedBudget,
    finance?.matchFunding,
  ].some((value) => value !== null && value !== undefined && value !== "");
}

export function planItemRequiresReview(item) {
  if (
    !item ||
    item.reviewStatus === "EXCLUDED" ||
    item.resolutionStatus === "EXCLUDED"
  )
    return false;
  return (
    item.reviewStatus === "REVIEW_REQUIRED" ||
    !item.startDate ||
    !item.endDate
  );
}

export function requiresContractSource(item) {
  if (!item) return false;
  if (
    item.status === "EXCLUDED" ||
    item.reviewStatus === "EXCLUDED" ||
    item.resolutionStatus === "EXCLUDED"
  )
    return false;
  return !(item.origin === "HUMAN" && Boolean(item.humanConfirmedBy));
}

export function summarizeRequiredProjectFields(project = {}, requiredKeys = []) {
  const fields = requiredKeys.map((key) => project[key]).filter(Boolean);
  return {
    missing: fields.filter((field) => field.status === "MISSING").length,
    conflicts: fields.filter((field) => field.status === "CONFLICT").length,
    sources: fields.reduce(
      (total, field) => total + (field.sourceRefs?.length || 0),
      0,
    ),
  };
}
