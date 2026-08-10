const clean = (value) => String(value ?? "").trim();

export function normaliseCompanyNumber(value) {
  return clean(value)
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, "");
}

export function normaliseEmail(value) {
  return clean(value).toLowerCase();
}

export function isValidEmail(value) {
  const email = normaliseEmail(value);
  return !email || /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/i.test(email);
}

export function normaliseWebsiteDomain(value) {
  const website = clean(value);
  if (!website) return "";
  try {
    const url = new URL(
      /^[a-z][a-z\d+.-]*:\/\//i.test(website) ? website : `https://${website}`,
    );
    return url.hostname.toLowerCase().replace(/^www\./, "");
  } catch {
    return "";
  }
}

function firstIdentity(row) {
  const companyNumber = normaliseCompanyNumber(row.companyNumber);
  const domain = normaliseWebsiteDomain(row.website);
  const email = normaliseEmail(row.contactEmail);
  if (companyNumber) return `number:${companyNumber}`;
  if (domain) return `domain:${domain}`;
  if (email) return `email:${email}`;
  return "";
}

function indexOrganisations(organisations, contacts) {
  const byNumber = new Map();
  const byDomain = new Map();
  const byEmail = new Map();
  for (const organisation of organisations || []) {
    const number = normaliseCompanyNumber(organisation.companyNumber);
    const domain = normaliseWebsiteDomain(organisation.website);
    const email = normaliseEmail(organisation.primaryContact?.email);
    if (number) byNumber.set(number, organisation._id);
    if (domain) byDomain.set(domain, organisation._id);
    if (email) byEmail.set(email, organisation._id);
  }
  for (const contact of contacts || []) {
    const email = normaliseEmail(contact.email);
    if (email && contact.organisationId)
      byEmail.set(email, contact.organisationId);
  }
  return { byNumber, byDomain, byEmail };
}

export function prepareCompanyImport({
  rows = [],
  organisations = [],
  contacts = [],
  existingProjectLinks = [],
}) {
  const indexes = indexOrganisations(organisations, contacts);
  const linkedOrganisationIds = new Set(
    existingProjectLinks.map((item) => item.organisationId),
  );
  const seenIdentities = new Set();

  return rows.map((input, index) => {
    const row = {
      rowNumber: index + 2,
      companyName: clean(input.companyName),
      companyNumber: clean(input.companyNumber),
      website: clean(input.website),
      sector: clean(input.sector),
      city: clean(input.city),
      contactName: clean(input.contactName),
      contactEmail: normaliseEmail(input.contactEmail),
      contactRole: clean(input.contactRole),
      ownerId: clean(input.ownerId),
      stage: clean(input.stage),
      organisationId: null,
      status: "NEW",
      errors: [],
    };
    if (!row.companyName) row.errors.push("Company name is required");
    if (!isValidEmail(row.contactEmail))
      row.errors.push("Contact email is not valid");
    if (row.website && !normaliseWebsiteDomain(row.website))
      row.errors.push("Website is not valid");
    if (row.errors.length) {
      row.status = "INVALID";
      return row;
    }

    const identity = firstIdentity(row);
    if (identity && seenIdentities.has(identity)) {
      row.status = "DUPLICATE";
      row.errors.push("This company appears earlier in the same file");
      return row;
    }
    if (identity) seenIdentities.add(identity);

    const matches = new Set();
    const number = normaliseCompanyNumber(row.companyNumber);
    const domain = normaliseWebsiteDomain(row.website);
    const email = normaliseEmail(row.contactEmail);
    if (number && indexes.byNumber.has(number))
      matches.add(indexes.byNumber.get(number));
    if (domain && indexes.byDomain.has(domain))
      matches.add(indexes.byDomain.get(domain));
    if (email && indexes.byEmail.has(email))
      matches.add(indexes.byEmail.get(email));
    if (matches.size > 1) {
      row.status = "CONFLICT";
      row.errors.push(
        "The company number, website and email point to different CRM organisations",
      );
      return row;
    }
    if (matches.size === 1) {
      row.organisationId = [...matches][0];
      row.status = linkedOrganisationIds.has(row.organisationId)
        ? "ALREADY_LINKED"
        : "MATCHED";
    }
    return row;
  });
}

export function summariseCompanyImport(rows = []) {
  return rows.reduce(
    (summary, row) => {
      const key = String(row.status || "INVALID").toLowerCase();
      summary[key] = (summary[key] || 0) + 1;
      summary.total += 1;
      return summary;
    },
    {
      total: 0,
      new: 0,
      matched: 0,
      already_linked: 0,
      duplicate: 0,
      conflict: 0,
      invalid: 0,
    },
  );
}
