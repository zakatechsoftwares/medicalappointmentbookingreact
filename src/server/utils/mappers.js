import { videoWindow } from "./time.js";

// Turn database rows into the JSON shapes the React app expects.

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const isUuid = (v) => typeof v === "string" && UUID_RE.test(v);

/** "Abdul Rahman Bello" -> { firstName: "Abdul Rahman", lastName: "Bello" } (EMR stores names split) */
export function splitName(full) {
  const parts = String(full).trim().split(/\s+/);
  if (parts.length === 1) return { firstName: parts[0], lastName: "" };
  return { firstName: parts.slice(0, -1).join(" "), lastName: parts[parts.length - 1] };
}

export const fullName = (row) => [row.firstName, row.lastName].filter(Boolean).join(" ");

export const ACTIVE_STATUSES = ["PENDING", "CONFIRMED"];

export function toPublicUser(row) {
  return {
    id: row.id,
    name: fullName(row),
    email: row.email,
    phone: row.phone,
    role: row.role.toLowerCase(),
    // For doctor accounts: which doctor profile they are
    doctorId: row.doctorId ?? null,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

export function toPublicDoctor(row) {
  return {
    id: row.id,
    name: `${row.title} ${fullName(row)}`.trim(),
    speciality: row.speciality,
    experience: row.experience,
    profilePic: row.profilePic || "",
    consultationFee: row.consultationFee,
    workingDays: row.workingDays,
    ratings: Math.round(row.ratingAverage * 10) / 10,
    ratingCount: row.ratingCount,
    offersVideo: row.offersVideo,
    bio: row.bio || "",
    // Shown to patients: checked with MDCN, and until when the licence runs
    verified: Boolean(row.verifiedAt),
    mdcnNumber: row.verifiedAt ? row.mdcnNumber : null,
    licenceExpiresOn: row.verifiedAt ? row.licenceExpiresOn : null,
  };
}

/** Expects an appointment row joined with doctor columns aliased doctorTitle/doctorFirstName/... */
export function toPublicAppointment(row) {
  return {
    id: row.id,
    patientName: row.patientName,
    phoneNumber: row.phoneNumber,
    date: row.date,
    timeSlot: row.timeSlot,
    status: row.status.toLowerCase(),
    reason: row.reason,
    visitType: row.visitType === "VIDEO" ? "video" : "in_person",
    videoConsented: Boolean(row.videoConsentAt),
    // When the video room can be entered (exact instants, so the browser's time zone doesn't matter)
    ...(row.visitType === "VIDEO" ? videoTimes(row.date, row.timeSlot) : {}),
    doctorId: row.doctorId,
    doctorName: `${row.doctorTitle} ${row.doctorFirstName} ${row.doctorLastName}`.trim(),
    doctorSpeciality: row.doctorSpeciality,
    payment: {
      status: (row.paymentStatus || "NOT_REQUIRED").toLowerCase(),
      amount: Number(row.amountDue || 0),
      paidAt: row.paidAt ?? null,
      // Unpaid online bookings are released at this moment
      holdExpiresAt: row.paymentStatus === "UNPAID" && row.holdExpiresAt ? new Date(row.holdExpiresAt).toISOString() : null,
    },
    cancelReason: row.cancelReason ?? null,
    // The doctor has signed a visit summary (and maybe a prescription)
    hasSummary: row.noteStatus === "signed",
    createdAt: row.createdAt,
  };
}

export function toPublicReview(row) {
  return {
    id: row.id,
    doctorId: row.doctorId,
    author: row.authorName,
    rating: row.rating,
    comment: row.comment,
    createdAt: row.createdAt,
  };
}

/** For the clinic desk: the appointment plus who booked it */
export function toClinicAppointment(row) {
  return {
    ...toPublicAppointment(row),
    accountName: fullName({ firstName: row.userFirstName, lastName: row.userLastName }),
    accountEmail: row.userEmail,
    hasVideoRoom: Boolean(row.videoRoomName),
    paidVia: row.paidVia ?? null,
    // null, "draft" or "signed"
    noteStatus: row.noteStatus ?? null,
  };
}

function videoTimes(date, timeSlot) {
  const { opensAt, closesAt } = videoWindow(date, timeSlot);
  return { videoOpensAt: opensAt.toISOString(), videoClosesAt: closesAt.toISOString() };
}
