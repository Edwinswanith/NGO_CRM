import ExcelJS from "exceljs";

const colours = {
  navy: "FF0B1D3A",
  teal: "FF009B83",
  pale: "FFE8F6F3",
  line: "FFDCE5EC",
  white: "FFFFFFFF",
  text: "FF17243B",
};

function titleCase(value) {
  return String(value)
    .replace(/([a-z])([A-Z])/g, "$1 $2")
    .replaceAll("_", " ")
    .replace(/^./, (character) => character.toUpperCase());
}

function serializable(value) {
  if (value == null) return null;
  if (value instanceof Date) return value;
  if (Array.isArray(value))
    return value
      .map((item) => (typeof item === "object" ? JSON.stringify(item) : item))
      .join(", ");
  if (typeof value === "object") return JSON.stringify(value);
  return value;
}

function rowColumns(rows) {
  const keys = [];
  for (const row of rows) {
    for (const key of Object.keys(row || {})) {
      if (["seedTag", "sourceRefs"].includes(key) || keys.includes(key))
        continue;
      keys.push(key);
    }
  }
  return keys;
}

function formatWorksheet(worksheet, title, columns) {
  worksheet.views = [{ state: "frozen", ySplit: 2 }];
  if (columns.length)
    worksheet.autoFilter = {
      from: { row: 2, column: 1 },
      to: { row: 2, column: columns.length },
    };
  worksheet.getRow(1).height = 30;
  worksheet.mergeCells(1, 1, 1, Math.max(1, columns.length));
  const titleCell = worksheet.getCell(1, 1);
  titleCell.value = title;
  titleCell.font = { bold: true, size: 16, color: { argb: colours.white } };
  titleCell.fill = {
    type: "pattern",
    pattern: "solid",
    fgColor: { argb: colours.navy },
  };
  titleCell.alignment = { vertical: "middle" };
  const header = worksheet.getRow(2);
  header.values = columns.map(titleCase);
  header.font = { bold: true, color: { argb: colours.text } };
  header.fill = {
    type: "pattern",
    pattern: "solid",
    fgColor: { argb: colours.pale },
  };
  header.eachCell((cell) => {
    cell.border = {
      bottom: { style: "thin", color: { argb: colours.teal } },
    };
  });
  columns.forEach((key, index) => {
    const column = worksheet.getColumn(index + 1);
    column.key = key;
    column.width = Math.min(48, Math.max(14, titleCase(key).length + 3));
  });
}

function addDataSheet(workbook, name, rows) {
  const worksheet = workbook.addWorksheet(name.slice(0, 31));
  const columns = rowColumns(rows);
  formatWorksheet(worksheet, name, columns);
  for (const row of rows) {
    const next = worksheet.addRow(
      columns.map((key) => serializable(row?.[key])),
    );
    next.alignment = { vertical: "top", wrapText: true };
    next.eachCell((cell) => {
      cell.border = {
        bottom: { style: "hair", color: { argb: colours.line } },
      };
      if (cell.value instanceof Date) cell.numFmt = "dd/mm/yyyy";
    });
  }
  columns.forEach((key, index) => {
    const column = worksheet.getColumn(index + 1);
    if (/date|createdAt|updatedAt|completedAt/i.test(key))
      column.numFmt = "dd/mm/yyyy";
    if (/progress|readiness|percent|rate/i.test(key)) column.numFmt = '0"%"';
    if (/budget|actual|forecast|expenditure|variance|amount/i.test(key))
      column.numFmt = "£#,##0.00;[Red]-£#,##0.00";
    if (/status/i.test(key) && worksheet.rowCount >= 3) {
      for (let row = 3; row <= worksheet.rowCount; row += 1) {
        worksheet.getCell(row, index + 1).dataValidation = {
          type: "list",
          allowBlank: true,
          formulae: [
            '"Planned,In progress,At risk,Blocked,Complete,Verified,Approved,Pending"',
          ],
        };
      }
      worksheet.addConditionalFormatting({
        ref: `${column.letter}3:${column.letter}${Math.max(3, worksheet.rowCount)}`,
        rules: [
          {
            type: "containsText",
            operator: "containsText",
            text: "Blocked",
            formulae: [`NOT(ISERROR(SEARCH("Blocked",${column.letter}3)))`],
            style: {
              fill: {
                type: "pattern",
                pattern: "solid",
                bgColor: { argb: "FFFFEBE8" },
              },
              font: { color: { argb: "FFB13F35" } },
            },
          },
        ],
      });
    }
  });
  return worksheet;
}

export function validateWorkbookProjection(projection) {
  const errors = [];
  const byId = Object.fromEntries(
    projection.sheets.map((sheet) => [sheet.id, sheet.rows || []]),
  );
  const summary = byId.summary?.[0] || {};
  const delivered = (byId.events || []).filter(
    (event) => event.status === "VERIFIED_COMPLETE",
  ).length;
  const attended = (byId.attendance || []).reduce(
    (total, row) => total + (Number(row.attended) || 0),
    0,
  );
  const outputs = (byId.outputs || []).filter(
    (output) => output.status === "Verified",
  ).length;
  if (Number(summary.eventsDelivered || 0) !== delivered)
    errors.push("Event delivered total does not reconcile");
  if (Number(summary.attended || 0) !== attended)
    errors.push("Attendance total does not reconcile");
  if (Number(summary.verifiedOutputs || 0) !== outputs)
    errors.push("Verified output total does not reconcile");
  for (const sheet of projection.sheets) {
    if (["summary", "performance"].includes(sheet.id)) continue;
    for (const [index, row] of (sheet.rows || []).entries()) {
      if (!row._id && !row.id && !row.sourceRecordId)
        errors.push(`${sheet.name} row ${index + 1} has no source ID`);
    }
  }
  return errors;
}

function dynamicWorkbook(workbook, projection) {
  for (const sheet of projection.sheets)
    addDataSheet(workbook, sheet.name, sheet.rows || []);
}

function medilinkWorkbook(workbook, projection) {
  const summary =
    projection.sheets.find((sheet) => sheet.id === "summary")?.rows?.[0] || {};
  const outputRows =
    projection.sheets.find((sheet) => sheet.id === "outputs")?.rows || [];
  const eventRows =
    projection.sheets.find((sheet) => sheet.id === "events")?.rows || [];
  const jobRows = outputRows.filter((row) =>
    /job/i.test(`${row.code || ""} ${row.name || ""}`),
  );
  addDataSheet(
    workbook,
    "Jobs created or safeguarded",
    jobRows.map((row, index) => ({
      "Job No.": index + 1,
      Employer: row.organisationName || row.organisationId || "",
      "Job Title": row.jobTitle || row.name || "",
      "Post holder": row.postHolder || "",
      "FTE created": Number(row.created || row.quantity || 0),
      "FTE safeguarded": Number(row.safeguarded || 0),
      "Source ID": row._id || row.id || "",
    })),
  );
  addDataSheet(
    workbook,
    "Enterprises",
    outputRows
      .filter((row) =>
        /enterprise|business|support/i.test(
          `${row.code || ""} ${row.name || ""} ${row.type || ""}`,
        ),
      )
      .map((row, index) => ({
        "No.": index + 1,
        "Name of Enterprise": row.organisationName || row.organisationId || "",
        Postcode: row.postcode || "",
        "Summary of activity / nature of support provided":
          row.description || row.name || "",
        "Date support started": row.startDate || null,
        "Date support completed": row.completedAt || null,
        "Non-financial support": row.nonFinancialSupport ? "yes" : "no",
        "Enterprise grant": row.grant ? "yes" : "no",
        "New markets": row.newMarkets ? "yes" : "no",
        "Source ID": row._id || row.id || "",
      })),
  );
  const performance = workbook.addWorksheet("Performance Summary");
  const metrics = [
    ["Project progress", summary.projectProgress || 0, 100],
    [
      "Events delivered",
      summary.eventsDelivered || 0,
      summary.eventsTarget || 0,
    ],
    [
      "Participants attended",
      summary.attended || 0,
      summary.participantTarget || 0,
    ],
    [
      "Verified outputs",
      summary.verifiedOutputs || 0,
      summary.outputTarget || 0,
    ],
  ];
  formatWorksheet(
    performance,
    "UKSPF Outputs and Outcomes - Performance Summary",
    ["Indicator", "Achieved", "Target", "Variance"],
  );
  metrics.forEach((metric, index) => {
    const rowNumber = index + 3;
    performance.addRow([
      metric[0],
      metric[1],
      metric[2],
      { formula: `B${rowNumber}-C${rowNumber}` },
    ]);
  });
  addDataSheet(
    workbook,
    "Event delivery",
    eventRows.map((event) => ({
      Event: event.name,
      Date: event.startDate,
      Venue: event.venue,
      Status: event.status,
      "Source ID": event._id || event.id,
    })),
  );
}

export async function buildWorkbookBuffer(projection, options = {}) {
  const workbook = new ExcelJS.Workbook();
  workbook.creator = "Connected Growth Lab";
  workbook.created = new Date();
  workbook.modified = new Date();
  if (options.adapter === "medilink-ukspf-v1")
    medilinkWorkbook(workbook, projection);
  else dynamicWorkbook(workbook, projection);
  const audit = workbook.addWorksheet("Generation audit");
  audit.state = "hidden";
  audit.addRows([
    ["Project ID", projection.projectId],
    ["Generated at", projection.generatedAt],
    ["Adapter", options.adapter || "dynamic-v1"],
    ["Source", "Connected Growth CRM normalized records"],
  ]);
  return Buffer.from(await workbook.xlsx.writeBuffer());
}

export async function inspectWorkbookBuffer(buffer) {
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(buffer);
  const errors = [];
  const externalLinks = [];
  for (const worksheet of workbook.worksheets) {
    worksheet.eachRow((row) =>
      row.eachCell((cell) => {
        const value = cell.value;
        const formula =
          value && typeof value === "object" && "formula" in value
            ? value.formula
            : null;
        if (formula && /\[[^\]]+\]/.test(formula))
          externalLinks.push(`${worksheet.name}!${cell.address}`);
        if (formula && !/^[A-Z]+\d+-[A-Z]+\d+$/.test(formula))
          errors.push(`${worksheet.name}!${cell.address}:unsupported formula`);
        const rendered = String(value?.result ?? value ?? "");
        if (/#REF!|#DIV\/0!|#VALUE!|#NAME\?|#N\/A/i.test(rendered))
          errors.push(`${worksheet.name}!${cell.address}:${rendered}`);
      }),
    );
  }
  return {
    sheetNames: workbook.worksheets.map((sheet) => sheet.name),
    errors,
    externalLinks,
  };
}
