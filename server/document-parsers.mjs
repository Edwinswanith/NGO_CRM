import { createHash } from "node:crypto";
import { get } from "@vercel/blob";
import ExcelJS from "exceljs";
import JSZip from "jszip";
import mammoth from "mammoth";
import { isLocalAsset, readLocalAsset } from "./local-store.mjs";
import { createR2Store, isR2Asset } from "./r2-store.mjs";

let pdfJsRuntime;

function loadPdfJs() {
  pdfJsRuntime ||= import("@napi-rs/canvas").then((canvas) => {
    globalThis.DOMMatrix ??= canvas.DOMMatrix;
    globalThis.ImageData ??= canvas.ImageData;
    globalThis.Path2D ??= canvas.Path2D;
    return import("pdfjs-dist/legacy/build/pdf.mjs");
  });
  return pdfJsRuntime;
}

async function streamToBuffer(stream, limit = 50 * 1024 * 1024) {
  const reader = stream.getReader();
  const chunks = [];
  let length = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    length += value.length;
    if (length > limit)
      throw new Error("Document exceeds the extraction size limit");
    chunks.push(Buffer.from(value));
  }
  return Buffer.concat(chunks);
}

export async function downloadAssetBuffer(asset) {
  const limit = Math.min(Number(asset.size || 0) + 1_048_576, 51 * 1024 * 1024);
  if (isLocalAsset(asset)) return readLocalAsset(asset, limit);
  if (isR2Asset(asset)) return createR2Store().read(asset.pathname, limit);
  const result = await get(asset.pathname, {
    access: "private",
    token: process.env.BLOB_READ_WRITE_TOKEN,
    useCache: false,
  });
  if (!result || result.statusCode !== 200)
    throw new Error(`Private asset ${asset._id} could not be read`);
  return streamToBuffer(result.stream, limit);
}

async function parsePdf(asset, buffer) {
  const pdfjsLib = await loadPdfJs();
  const pdf = await pdfjsLib.getDocument({ data: new Uint8Array(buffer) })
    .promise;
  const pages = [];
  let truncatedPageTextCount = 0;
  const parsedPageCount = Math.min(pdf.numPages, 500);
  for (let pageNumber = 1; pageNumber <= parsedPageCount; pageNumber += 1) {
    const page = await pdf.getPage(pageNumber);
    const content = await page.getTextContent();
    const extractedText = content.items
      .map((item) => item.str)
      .join(" ")
      .replace(/\s+/g, " ")
      .trim();
    const textTruncated = extractedText.length > 100_000;
    if (textTruncated) truncatedPageTextCount += 1;
    pages.push({
      locatorType: "pdf_page",
      page: pageNumber,
      text: extractedText.slice(0, 100_000),
      rawCharCount: extractedText.length,
      textTruncated,
    });
  }
  return {
    assetId: asset._id,
    mimeType: asset.mimeType,
    pages,
    buffer,
    sourceAccounting: {
      complete:
        parsedPageCount === pdf.numPages && truncatedPageTextCount === 0,
      sourcePageCount: pdf.numPages,
      parsedPageCount,
      omittedPageCount: pdf.numPages - parsedPageCount,
      truncatedPageTextCount,
    },
  };
}

async function assertSafeOpenXml(buffer) {
  const archive = await JSZip.loadAsync(buffer, {
    checkCRC32: true,
    createFolders: false,
  });
  const entries = Object.values(archive.files);
  if (entries.length > 10_000)
    throw new Error("OpenXML package contains too many entries");
  const total = entries.reduce(
    (sum, entry) => sum + Number(entry?._data?.uncompressedSize || 0),
    0,
  );
  if (total > 250 * 1024 * 1024)
    throw new Error("OpenXML package exceeds the decompression safety limit");
}

async function parseDocx(asset, buffer) {
  await assertSafeOpenXml(buffer);
  const [raw, html] = await Promise.all([
    mammoth.extractRawText({ buffer }),
    mammoth.convertToHtml({ buffer }),
  ]);
  const blocks = raw.value
    .split(/\n{2,}/)
    .map((text, index) => ({
      locatorType: "paragraph",
      paragraph: index + 1,
      section: `Paragraph ${index + 1}`,
      text: text.replace(/\s+/g, " ").trim(),
    }))
    .filter((item) => item.text);
  const decodeHtml = (value) =>
    value
      .replaceAll("&amp;", "&")
      .replaceAll("&lt;", "<")
      .replaceAll("&gt;", ">")
      .replaceAll("&quot;", '"')
      .replaceAll("&#39;", "'")
      .replace(/&#(\d+);/g, (_match, code) =>
        String.fromCodePoint(Number(code)),
      );
  const tables = [...html.value.matchAll(/<table\b[^>]*>([\s\S]*?)<\/table>/gi)]
    .map((match, index) => ({
      locatorType: "table",
      table: index + 1,
      section: `Table ${index + 1}`,
      text: decodeHtml(
        match[1]
          .replace(/<br\s*\/?\s*>/gi, "\n")
          .replace(/<\/t[dh]>/gi, " | ")
          .replace(/<\/tr>/gi, "\n")
          .replace(/<[^>]+>/g, " ")
          .replace(/[ \t]+/g, " ")
          .replace(/ *\| *\n/g, "\n")
          .replace(/\n{2,}/g, "\n")
          .trim(),
      ),
    }))
    .filter((item) => item.text);
  return {
    assetId: asset._id,
    mimeType: asset.mimeType,
    blocks,
    tables,
    structuralHtml: html.value.slice(0, 500_000),
    sourceAccounting: {
      complete: true,
      paragraphCount: blocks.length,
      tableCount: tables.length,
    },
  };
}

async function parseXlsx(asset, buffer) {
  await assertSafeOpenXml(buffer);
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(buffer);
  const sheets = [];
  let truncatedSheetCount = 0;
  for (const worksheet of workbook.worksheets.slice(0, 30)) {
    const rows = [];
    const maxRows = Math.min(worksheet.rowCount, 5000);
    const maxColumns = Math.min(worksheet.columnCount, 100);
    const truncated =
      maxRows < worksheet.rowCount || maxColumns < worksheet.columnCount;
    if (truncated) truncatedSheetCount += 1;
    for (let rowNumber = 1; rowNumber <= maxRows; rowNumber += 1) {
      const row = worksheet.getRow(rowNumber);
      const values = [];
      for (let column = 1; column <= maxColumns; column += 1) {
        const cell = row.getCell(column);
        const value = cell.value;
        values.push(
          value && typeof value === "object" && "formula" in value
            ? `[FORMULA:${value.formula}]`
            : value instanceof Date
              ? value.toISOString()
              : value?.richText
                ? value.richText.map((part) => part.text).join("")
                : (value ?? null),
        );
      }
      if (values.some((value) => value !== null && value !== ""))
        rows.push({ row: rowNumber, values });
    }
    sheets.push({
      locatorType: "xlsx_range",
      sheet: worksheet.name,
      range: `A1:${worksheet.getColumn(Math.max(1, maxColumns)).letter}${Math.max(1, maxRows)}`,
      rows,
      sourceRowCount: worksheet.rowCount,
      sourceColumnCount: worksheet.columnCount,
      truncated,
    });
  }
  return {
    assetId: asset._id,
    mimeType: asset.mimeType,
    sheets,
    sourceAccounting: {
      complete: workbook.worksheets.length <= 30 && truncatedSheetCount === 0,
      sourceSheetCount: workbook.worksheets.length,
      parsedSheetCount: sheets.length,
      omittedSheetCount: Math.max(
        0,
        workbook.worksheets.length - sheets.length,
      ),
      truncatedSheetCount,
    },
  };
}

export async function parseAsset(asset) {
  const buffer = await downloadAssetBuffer(asset);
  const checksum = createHash("sha256").update(buffer).digest("hex");
  if (asset.checksum && checksum !== asset.checksum)
    throw new Error(`Private asset ${asset._id} failed its integrity check`);
  return parseAssetBuffer(asset, buffer);
}

export async function parseAssetBuffer(asset, buffer) {
  if (asset.mimeType === "application/pdf") return parsePdf(asset, buffer);
  if (
    asset.mimeType ===
    "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
  )
    return parseDocx(asset, buffer);
  if (
    asset.mimeType ===
    "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
  )
    return parseXlsx(asset, buffer);
  if (["image/jpeg", "image/png"].includes(asset.mimeType))
    return { assetId: asset._id, mimeType: asset.mimeType, buffer };
  throw new Error(`Unsupported contract asset type ${asset.mimeType}`);
}

export function parsedPackageText(parsedDocuments) {
  return parsedDocuments
    .map((document) => {
      if (document.pages)
        return document.pages
          .map(
            (page) =>
              `[asset=${document.assetId}; page=${page.page}] ${page.text}`,
          )
          .join("\n");
      if (document.blocks)
        return document.blocks
          .map(
            (block) =>
              `[asset=${document.assetId}; paragraph=${block.paragraph}] ${block.text}`,
          )
          .join("\n");
      if (document.sheets)
        return document.sheets
          .map(
            (sheet) =>
              `[asset=${document.assetId}; sheet=${sheet.sheet}; range=${sheet.range}]\n${sheet.rows
                .map((row) => `${row.row}: ${JSON.stringify(row.values)}`)
                .join("\n")}`,
          )
          .join("\n");
      return `[asset=${document.assetId}; image document]`;
    })
    .join("\n\n")
    .slice(0, 3_500_000);
}
