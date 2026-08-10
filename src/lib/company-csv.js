const headerAliases = {
  companyname: "companyName",
  organisationname: "companyName",
  organizationname: "companyName",
  company: "companyName",
  companynumber: "companyNumber",
  companieshousenumber: "companyNumber",
  website: "website",
  domain: "website",
  sector: "sector",
  city: "city",
  contactname: "contactName",
  primarycontact: "contactName",
  contactemail: "contactEmail",
  email: "contactEmail",
  contactrole: "contactRole",
  jobtitle: "contactRole",
  owner: "ownerId",
  ownerid: "ownerId",
  stage: "stage",
};

function parseRows(text) {
  const rows = [];
  let row = [];
  let cell = "";
  let quoted = false;
  const source = String(text || "").replace(/^\uFEFF/, "");
  for (let index = 0; index < source.length; index += 1) {
    const character = source[index];
    if (quoted) {
      if (character === '"' && source[index + 1] === '"') {
        cell += '"';
        index += 1;
      } else if (character === '"') {
        quoted = false;
      } else {
        cell += character;
      }
    } else if (character === '"') {
      quoted = true;
    } else if (character === ",") {
      row.push(cell);
      cell = "";
    } else if (character === "\n") {
      row.push(cell.replace(/\r$/, ""));
      rows.push(row);
      row = [];
      cell = "";
    } else {
      cell += character;
    }
  }
  if (cell || row.length) {
    row.push(cell.replace(/\r$/, ""));
    rows.push(row);
  }
  return rows.filter((values) => values.some((value) => value.trim()));
}

const normaliseHeader = (value) =>
  String(value || "")
    .toLowerCase()
    .replace(/[^a-z0-9]/g, "");

export function parseCompanyCsv(text) {
  const [headings = [], ...dataRows] = parseRows(text);
  const fields = headings.map(
    (heading) => headerAliases[normaliseHeader(heading)] || null,
  );
  if (!fields.includes("companyName"))
    throw new Error("CSV must include a Company name column");
  return dataRows.map((values) =>
    Object.fromEntries(
      fields
        .map((field, index) => [field, String(values[index] || "").trim()])
        .filter(([field]) => field),
    ),
  );
}
