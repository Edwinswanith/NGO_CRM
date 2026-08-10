import PDFDocument from "pdfkit";
import sharp from "sharp";
import {
  AlignmentType,
  Document,
  HeadingLevel,
  ImageRun,
  Packer,
  Paragraph,
  TextRun,
} from "docx";

function claimSections(report, claims) {
  return [
    {
      title: "Delivery position",
      claims: claims.filter((claim) =>
        /project|plan|risk|obligation|event|attendance/i.test(claim.factKey),
      ),
    },
    {
      title: "Outputs, evidence and finance",
      claims: claims.filter((claim) =>
        /output|evidence|finance/i.test(claim.factKey),
      ),
    },
    {
      title: "Source register",
      claims,
    },
  ].filter((section) => section.claims.length);
}

export async function buildReportPdf(report, snapshot, claims, photos = []) {
  return new Promise((resolve, reject) => {
    const document = new PDFDocument({ size: "A4", margin: 54 });
    const chunks = [];
    document.on("data", (chunk) => chunks.push(chunk));
    document.on("end", () => resolve(Buffer.concat(chunks)));
    document.on("error", reject);
    document
      .fillColor("#0b1d3a")
      .font("Helvetica-Bold")
      .fontSize(10)
      .text("CONNECTED GROWTH LAB");
    document.moveDown(1.3).fontSize(24).text(report.name);
    document
      .moveDown(0.4)
      .fillColor("#53647d")
      .font("Helvetica")
      .fontSize(10)
      .text(
        `${report.reportingPeriod} • As at ${new Date(snapshot.asOf).toLocaleDateString("en-GB")} • Version ${report.version || 1}`,
      );
    document.moveDown(1.5);
    for (const section of claimSections(report, claims)) {
      if (document.y > 690) document.addPage();
      document
        .fillColor("#0b1d3a")
        .font("Helvetica-Bold")
        .fontSize(15)
        .text(section.title);
      document.moveDown(0.45);
      for (const claim of section.claims) {
        document
          .fillColor("#17243b")
          .font("Helvetica")
          .fontSize(10.5)
          .text(`• ${claim.text}`, { lineGap: 2 });
        document
          .fillColor("#66758b")
          .fontSize(8)
          .text(`Sources: ${claim.sourceRecordIds.join(", ")}`);
        document.moveDown(0.45);
      }
      document.moveDown(0.8);
    }
    if (photos.length) {
      document.addPage();
      document
        .fillColor("#0b1d3a")
        .font("Helvetica-Bold")
        .fontSize(15)
        .text("Verified event photographs");
      document
        .moveDown(0.35)
        .fillColor("#66758b")
        .font("Helvetica")
        .fontSize(9)
        .text(
          "Only verified photographs with recorded publication consent are included.",
        );
      for (const [index, photo] of photos.entries()) {
        if (index > 0) document.addPage();
        document.moveDown(1);
        document.image(photo.buffer, {
          fit: [486, 580],
          align: "center",
          valign: "center",
        });
        document
          .moveDown(0.6)
          .fillColor("#53647d")
          .fontSize(8.5)
          .text(`${photo.asset.name} • Source ${photo.asset.assetId}`);
      }
    }
    document.end();
  });
}

export async function buildReportDocx(report, snapshot, claims, photos = []) {
  const children = [
    new Paragraph({
      text: "CONNECTED GROWTH LAB",
      heading: HeadingLevel.HEADING_3,
    }),
    new Paragraph({ text: report.name, heading: HeadingLevel.TITLE }),
    new Paragraph({
      alignment: AlignmentType.LEFT,
      children: [
        new TextRun({
          text: `${report.reportingPeriod} • As at ${new Date(snapshot.asOf).toLocaleDateString("en-GB")} • Version ${report.version || 1}`,
          color: "53647D",
        }),
      ],
    }),
  ];
  for (const section of claimSections(report, claims)) {
    children.push(
      new Paragraph({ text: section.title, heading: HeadingLevel.HEADING_1 }),
    );
    for (const claim of section.claims) {
      children.push(
        new Paragraph({
          bullet: { level: 0 },
          children: [new TextRun(claim.text)],
        }),
        new Paragraph({
          children: [
            new TextRun({
              text: `Sources: ${claim.sourceRecordIds.join(", ")}`,
              italics: true,
              color: "66758B",
              size: 18,
            }),
          ],
        }),
      );
    }
  }
  if (photos.length) {
    children.push(
      new Paragraph({
        text: "Verified event photographs",
        heading: HeadingLevel.HEADING_1,
      }),
      new Paragraph({
        children: [
          new TextRun({
            text: "Only verified photographs with recorded publication consent are included.",
            color: "66758B",
            italics: true,
          }),
        ],
      }),
    );
    for (const photo of photos) {
      const metadata = await sharp(photo.buffer).metadata();
      const width = Number(metadata.width || 1200);
      const height = Number(metadata.height || 800);
      const scale = Math.min(540 / width, 420 / height, 1);
      children.push(
        new Paragraph({
          children: [
            new ImageRun({
              type: photo.asset.mimeType === "image/png" ? "png" : "jpg",
              data: photo.buffer,
              transformation: {
                width: Math.max(1, Math.round(width * scale)),
                height: Math.max(1, Math.round(height * scale)),
              },
              altText: {
                title: photo.asset.name,
                description: "Verified event photograph",
                name: photo.asset.name,
              },
            }),
          ],
        }),
        new Paragraph({
          children: [
            new TextRun({
              text: `${photo.asset.name} • Source ${photo.asset.assetId}`,
              color: "66758B",
              italics: true,
              size: 18,
            }),
          ],
        }),
      );
    }
  }
  const document = new Document({ sections: [{ children }] });
  return Packer.toBuffer(document);
}
