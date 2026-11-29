// --------------------------- Doctors ---------------------------
export interface DoctorType {
  id: string;
  name: string;
  speciality: string;
  experience: number;
  profilePic: string;
  consultationFee: number;
  workingDays: number[];
  ratings: number;
  ratingCount: number;
  offersVideo: boolean;
  bio?: string;
  /** Registration and licence checked with MDCN */
  verified?: boolean;
  mdcnNumber?: string | null;
  licenceExpiresOn?: string | null;
}

export interface SlotType {
  time: string;
  available: boolean;
}

export interface SlotsResponse {
  date: string;
  worksThisDay: boolean;
  slots: SlotType[];
}

// --------------------------- Reviews ---------------------------
export interface ReviewType {
  id: string;
  doctorId: string;
  author: string;
  rating: number;
  comment: string;
  createdAt: string;
}

// --------------------------- Appointments ---------------------------
// Same values as the EMR (lower-cased). "pending" = booked online, awaiting the clinic's confirmation.
export type AppointmentStatus = "pending" | "confirmed" | "completed" | "cancelled";

export type VisitType = "in_person" | "video";

export interface VideoJoinResponse {
  serverUrl: string; // LiveKit project URL (wss://…)
  token: string;
  doctorName?: string;
  patientName?: string;
}

export const isActiveBooking = (b: { status: AppointmentStatus }) =>
  b.status === "pending" || b.status === "confirmed";

export interface BookingType {
  id: string;
  patientName: string;
  phoneNumber: string;
  doctorId: string;
  doctorName: string;
  doctorSpeciality: string;
  date: string; // YYYY-MM-DD
  timeSlot: string; // HH:MM
  status: AppointmentStatus;
  reason: string;
  visitType: VisitType;
  videoConsented: boolean;
  videoOpensAt?: string; // ISO instant, video visits only
  videoClosesAt?: string;
  payment?: PaymentInfo;
  cancelReason?: string | null;
  /** The doctor has signed a visit summary */
  hasSummary?: boolean;
  createdAt: string;
}

export type PaymentStatus = "not_required" | "unpaid" | "pay_at_clinic" | "paid" | "refund_due" | "refunded";
export interface PaymentInfo {
  status: PaymentStatus;
  amount: number;
  paidAt: string | null;
  /** Unpaid online bookings are released at this moment */
  holdExpiresAt: string | null;
}

export interface NewBookingType {
  doctorId: string;
  patientName: string;
  phoneNumber: string;
  date: string;
  timeSlot: string;
  reason?: string;
  visitType?: VisitType;
  /** In-person visits only: pay at the front desk instead of online */
  payAtClinic?: boolean;
}

// --------------------------- Medical report ---------------------------
export interface ReportDataType {
  name: string;
  email: string;
  phoneNumber: string;
  doctorName: string;
  speciality: string;
}

// --------------------------- User ---------------------------
export interface UserType {
  id: string;
  name: string;
  email: string;
  phone: string;
  /** patient books visits; doctor sees their own patients; admin is the front desk */
  role: "patient" | "doctor" | "admin";
  /** For doctor accounts: the doctor profile they are */
  doctorId: string | null;
  createdAt: string;
  updatedAt: string;
}
