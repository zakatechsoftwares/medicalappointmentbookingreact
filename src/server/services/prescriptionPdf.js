// Renders a signed prescription as a one-page A5 PDF, with a QR code that opens the
// public check page, so a pharmacist can confirm it's genuine.
import PDFDocument from "pdfkit";
import QRCode from "qrcode";

const INK = "#16302b";
const SOFT = "#4b5d58";
const LEAF = "#1d7a55";
const LINE = "#d6ddd9";

/**
 * @param {object} p
 * @param {{ title, firstName, lastName, speciality, mdcnNumber }} p.doctor
 * @param {{ name, phone }} p.patient
 * @param {object} p.note  signed note (diagnosis, medicines, followUp, rxCode, signedAt)
 * @param {string} p.visitDate  YYYY-MM-DD
 * @param {string} p.verifyUrl
 * @returns {Promise<Buffer>}
 */
export async function renderPrescriptionPdf({ doctor, patient, note, visitDate, verifyUrl }) {
  const qr = await QRCode.toBuffer(verifyUrl, { margin: 0, width: 220, color: { dark: INK, light: "#ffffff" } });
  const doc = new PDFDocument({ size: "A5", margins: { top: 40, bottom: 40, left: 40, right: 40 }, info: {
    Title: `Prescription ${note.rxCode}`,
    Author: `${doctor.title} ${doctor.firstName} ${doctor.lastName}`,
    Creator: "Zakatech Health",
  } });
  const chunks = [];
  doc.on("data", (c) => chunks.push(c));
  const done = new Promise((resolve) => doc.on("end", () => resolve(Buffer.concat(chunks))));

  const W = doc.page.width - 80;
  const left = 40;
  const date = (d) =>
    new Date(`${String(d).slice(0, 10)}T12:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric" });

  // Header
  doc.fillColor(LEAF).font("Helvetica-Bold").fontSize(15).text("Zakatech Health", left, 40);
  doc.fillColor(SOFT).font("Helvetica").fontSize(8.5).text("Prescription", left, 58);
  doc.image(qr, left + W - 62, 36, { width: 62 });
  doc.fillColor(SOFT).fontSize(6.5).text("Scan to check", left + W - 62, 100, { width: 62, align: "center" });

  // Doctor
  let y = 122;
  doc.moveTo(left, y).lineTo(left + W, y).strokeColor(LINE).lineWidth(0.8).stroke();
  y += 10;
  doc.fillColor(INK).font("Helvetica-Bold").fontSize(11).text(`${doctor.title} ${doctor.firstName} ${doctor.lastName}`, left, y);
  doc.font("Helvetica").fontSize(8.5).fillColor(SOFT)
    .text(`${doctor.speciality}  |  MDCN ${doctor.mdcnNumber || "not recorded"}`, left, y + 15);

  // Patient and date
  y += 38;
  const col = (label, value, x, w) => {
    doc.fillColor(SOFT).font("Helvetica").fontSize(7.5).text(label, x, y, { width: w });
    doc.fillColor(INK).font("Helvetica-Bold").fontSize(9.5).text(value, x, y + 10, { width: w });
  };
  col("Patient", patient.name, left, W * 0.4);
  col("Date", date(visitDate), left + W * 0.4, W * 0.31);
  col("Number", note.rxCode, left + W * 0.71, W * 0.29);
  y += 34;
  if (note.diagnosis) {
    doc.fillColor(SOFT).font("Helvetica").fontSize(7.5).text("Diagnosis", left, y);
    doc.fillColor(INK).font("Helvetica").fontSize(9.5).text(note.diagnosis, left, y + 10, { width: W });
    y = doc.y + 10;
  }

  // Medicines
  doc.moveTo(left, y).lineTo(left + W, y).strokeColor(LINE).stroke();
  y += 10;
  doc.fillColor(LEAF).font("Helvetica-Bold").fontSize(16).text("Rx", left, y);
  y += 24;
  note.medicines.forEach((m, i) => {
    if (y > doc.page.height - 150) {
      doc.addPage();
      y = 40;
    }
    doc.fillColor(INK).font("Helvetica-Bold").fontSize(10).text(`${i + 1}.  ${m.drug}${m.dose ? `  ${m.dose}` : ""}`, left, y, { width: W });
    y = doc.y + 2;
    const lower = (t) => (t ? t.charAt(0).toLowerCase() + t.slice(1) : t);
    const how = [m.route !== "oral" ? m.route : "by mouth", lower(m.frequency), m.duration ? `for ${m.duration}` : ""].filter(Boolean).join(", ");
    doc.fillColor(INK).font("Helvetica").fontSize(9).text(how.charAt(0).toUpperCase() + how.slice(1), left + 14, y, { width: W - 14 });
    y = doc.y + 1;
    if (m.instructions) {
      doc.fillColor(SOFT).fontSize(8.5).text(m.instructions, left + 14, y, { width: W - 14 });
      y = doc.y;
    }
    y += 9;
  });
  if (note.followUp) {
    doc.fillColor(SOFT).font("Helvetica").fontSize(7.5).text("Follow-up", left, y);
    doc.fillColor(INK).fontSize(9).text(note.followUp, left, y + 10, { width: W });
    y = doc.y + 10;
  }

  // Signature block
  const bottom = doc.page.height - 96;
  y = Math.max(y + 8, bottom);
  doc.moveTo(left, y).lineTo(left + W, y).strokeColor(LINE).stroke();
  doc.fillColor(INK).font("Helvetica-Oblique").fontSize(10)
    .text(`Signed electronically by ${doctor.title} ${doctor.firstName} ${doctor.lastName}`, left, y + 9, { width: W });
  doc.fillColor(SOFT).font("Helvetica").fontSize(7.5)
    .text(`${new Date(note.signedAt).toLocaleString("en-GB", { timeZone: "Africa/Lagos", dateStyle: "long", timeStyle: "short" })} (Lagos time)`, left, y + 24)
    .text("Pharmacist: scan the code above, or check this prescription at", left, y + 36, { width: W })
    .fillColor(LEAF).text(verifyUrl, left, y + 46, { width: W, link: verifyUrl });

  doc.end();
  return done;
}
