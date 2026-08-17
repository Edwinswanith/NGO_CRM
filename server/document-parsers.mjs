import { createHash } from "node:crypto";
import { get } from "@vercel/blob";
import CFB from "cfb";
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

const DOCX_MIME =
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
const XLSX_MIME =
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
const OUTLOOK_MIME = "application/vnd.ms-outlook";
const OLE_SIGNATURE = Buffer.from([
  0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1,
]);

function openXmlMime(buffer) {
  if (!Buffer.from(buffer).subarray(0, 4).equals(Buffer.from("PK\u0003\u0004")))
    return null;
  const head = Buffer.from(buffer).subarray(0, 128 * 1024).toString("latin1");
  if (head.includes("word/document.xml")) return DOCX_MIME;
  if (head.includes("xl/workbook.xml")) return XLSX_MIME;
  return null;
}

function compoundFilePackage(buffer) {
  if (!Buffer.from(buffer).subarray(0, 8).equals(OLE_SIGNATURE)) return null;
  const compound = CFB.read(buffer, { type: "buffer" });
  const packaged = CFB.find(compound, "Package");
  if (packaged?.content?.length) return Buffer.from(packaged.content);
  return null;
}

function embeddedOutlookMessage(buffer) {
  if (!Buffer.from(buffer).subarray(0, 8).equals(OLE_SIGNATURE)) return null;
  const outer = CFB.read(buffer, { type: "buffer" });
  const native = CFB.find(outer, "\u0001Ole10Native");
  if (!native?.content?.length) return null;
  const content = Buffer.from(native.content);
  const offset = content.indexOf(OLE_SIGNATURE);
  return offset >= 0 ? content.subarray(offset) : null;
}

function messageProperty(compound, tag) {
  const unicode = CFB.find(compound, `__substg1.0_${tag}001F`);
  if (unicode?.content?.length)
    return Buffer.from(unicode.content)
      .toString("utf16le")
      .replaceAll("\u0000", "")
      .trim();
  const ansi = CFB.find(compound, `__substg1.0_${tag}001E`);
  if (!ansi?.content?.length) return "";
  return new TextDecoder("windows-1252")
    .decode(Buffer.from(ansi.content))
    .replaceAll("\u0000", "")
    .trim();
}

function parseOutlookMessage(asset, buffer) {
  const messageBuffer = embeddedOutlookMessage(buffer) || buffer;
  if (!Buffer.from(messageBuffer).subarray(0, 8).equals(OLE_SIGNATURE))
    throw new Error("Embedded Outlook message has no readable compound payload");
  const message = CFB.read(messageBuffer, { type: "buffer" });
  const subject = messageProperty(message, "0037");
  const body = messageProperty(message, "1000");
  if (!subject && !body)
    throw new Error("Embedded Outlook message contains no readable text body");
  const blocks = [
    subject
      ? {
          locatorType: "message_subject",
          paragraph: 1,
          section: "Email subject",
          text: subject,
        }
      : null,
    body
      ? {
          locatorType: "message_body",
          paragraph: subject ? 2 : 1,
          section: "Email body",
          text: body.replace(/\s+/g, " ").trim(),
        }
      : null,
  ].filter(Boolean);
  return {
    assetId: asset._id,
    assetName: asset.name,
    mimeType: OUTLOOK_MIME,
    parentAssetId: asset.parentAssetId || null,
    embeddedPath: asset.embeddedPath || null,
    blocks,
    sourceAccounting: {
      complete: true,
      paragraphCount: blocks.length,
      messageSubjectPresent: Boolean(subject),
      messageBodyPresent: Boolean(body),
    },
  };
}

function safeEmbeddedName(parentAsset, path, mimeType, index) {
  const extension =
    mimeType === DOCX_MIME ? "docx" : mimeType === XLSX_MIME ? "xlsx" : "msg";
  const stem = String(parentAsset.name || "document")
    .replace(/\.docx$/i, "")
    .slice(0, 120);
  return `${stem} / embedded ${index + 1} (${path.split("/").at(-1)}).${extension}`;
}

async function extractEmbeddedOpenXml(asset, archive) {
  const entries = Object.keys(archive.files)
    .filter((path) => /^word\/embeddings\/[^/]+$/i.test(path))
    .sort();
  const embeddedDocuments = [];
  const embeddedObjects = [];
  for (const [index, path] of entries.entries()) {
    const raw = await archive.file(path).async("nodebuffer");
    let packageBuffer = raw;
    let reason = null;
    try {
      packageBuffer = compoundFilePackage(raw) || raw;
    } catch (error) {
      reason = `Embedded compound file could not be opened: ${error.message}`;
    }
    const outlookBuffer = !reason && embeddedOutlookMessage(raw);
    const mimeType =
      (!reason && openXmlMime(packageBuffer)) ||
      (outlookBuffer ? OUTLOOK_MIME : null);
    if (!mimeType) {
      embeddedObjects.push({
        path,
        status: "REVIEW_REQUIRED",
        mimeType: null,
        reason:
          reason ||
          "Embedded object uses an unsupported format and was not sent to the language model",
      });
      continue;
    }
    const childAsset = {
      _id: `${asset._id}::embedded-${index + 1}`,
      name: safeEmbeddedName(asset, path, mimeType, index),
      mimeType,
      size: packageBuffer.length,
      parentAssetId: asset._id,
      embeddedPath: path,
    };
    try {
      const parsed =
        mimeType === DOCX_MIME
          ? await parseDocx(childAsset, packageBuffer, false)
          : mimeType === XLSX_MIME
            ? await parseXlsx(childAsset, packageBuffer)
            : parseOutlookMessage(childAsset, raw);
      embeddedDocuments.push({
        ...parsed,
        parentAssetId: asset._id,
        embeddedPath: path,
      });
      embeddedObjects.push({
        path,
        assetId: childAsset._id,
        assetName: childAsset.name,
        status: parsed.sourceAccounting?.complete
          ? "EXTRACTED"
          : "REVIEW_REQUIRED",
        mimeType,
        reason: parsed.sourceAccounting?.complete
          ? null
          : "Embedded document exceeded a parser safety limit",
      });
    } catch (error) {
      embeddedObjects.push({
        path,
        assetId: childAsset._id,
        assetName: childAsset.name,
        status: "REVIEW_REQUIRED",
        mimeType,
        reason: `Embedded document could not be parsed: ${error.message}`,
      });
    }
  }
  return { embeddedDocuments, embeddedObjects };
}

async function parseDocx(asset, buffer, includeEmbedded = true) {
  await assertSafeOpenXml(buffer);
  const archive = includeEmbedded
    ? await JSZip.loadAsync(buffer, { checkCRC32: true, createFolders: false })
    : null;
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
  const embedded = archive
    ? await extractEmbeddedOpenXml(asset, archive)
    : { embeddedDocuments: [], embeddedObjects: [] };
  const unreadableEmbeddedObjectCount = embedded.embeddedObjects.filter(
    (item) => item.status !== "EXTRACTED",
  ).length;
  return {
    assetId: asset._id,
    assetName: asset.name,
    mimeType: asset.mimeType,
    parentAssetId: asset.parentAssetId || null,
    embeddedPath: asset.embeddedPath || null,
    blocks,
    tables,
    embeddedDocuments: embedded.embeddedDocuments,
    structuralHtml: html.value.slice(0, 500_000),
    sourceAccounting: {
      complete: unreadableEmbeddedObjectCount === 0,
      paragraphCount: blocks.length,
      tableCount: tables.length,
      embeddedObjectCount: embedded.embeddedObjects.length,
      parsedEmbeddedObjectCount: embedded.embeddedDocuments.length,
      unreadableEmbeddedObjectCount,
      embeddedObjects: embedded.embeddedObjects,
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
    assetName: asset.name,
    mimeType: asset.mimeType,
    parentAssetId: asset.parentAssetId || null,
    embeddedPath: asset.embeddedPath || null,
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

export function flattenParsedDocuments(parsedDocuments = []) {
  const flattened = [];
  const visit = (document) => {
    flattened.push(document);
    for (const embedded of document.embeddedDocuments || []) visit(embedded);
  };
  for (const document of parsedDocuments) visit(document);
  return flattened;
}

export function embeddedAssetsFromParsedDocuments(parsedDocuments = []) {
  return flattenParsedDocuments(parsedDocuments)
    .filter((document) => document.parentAssetId)
    .map((document) => ({
      _id: document.assetId,
      name:
        document.assetName ||
        `${document.parentAssetId} / ${document.embeddedPath}`,
      mimeType: document.mimeType,
      parentAssetId: document.parentAssetId,
      embeddedPath: document.embeddedPath,
      virtual: true,
    }));
}

export function parsedPackageText(parsedDocuments) {
  return flattenParsedDocuments(parsedDocuments)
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
