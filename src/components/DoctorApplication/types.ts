export type ApplicationStatus = "draft" | "submitted" | "needs_changes" | "approved" | "rejected";
export type NinStatus = "not_checked" | "matched" | "mismatch" | "not_found" | "verified_manually";

export interface AppDocument {
  id: string;
  kind: string;
  label: string;
  fileName: string;
  mimeType: string;
  size: number;
  uploadedAt: string;
}

export interface AppEvent {
  action: string;
  note: string | null;
  at: string;
  by: string | null;
}

export interface DoctorApplication {
  id: string;
  status: ApplicationStatus;
  title: string;
  firstName: string;
  lastName: string;
  dateOfBirth: string;
  speciality: string;
  experience: number;
  consultationFee: number | string;
  workingDays: number[];
  offersVideo: boolean;
  bio: string;
  mdcnNumber: string;
  registrationType: string;
  licenceExpiresOn: string;
  mdcnVerified: boolean;
  mdcnVerifiedAt: string | null;
  nin: {
    status: NinStatus;
    last4: string | null;
    checkedAt: string | null;
    sandbox: boolean;
    /** Checked by the built-in demo, not NIMC */
    demo?: boolean;
    /** null when no selfie was taken */
    faceMatched: boolean | null;
    faceScore?: number | null;
    nameOnRecord?: string | null;
    dobOnRecord?: string | null;
  };
  submittedAt: string | null;
  reviewedAt: string | null;
  reviewNote: string | null;
  doctorId: string | null;
  documents: AppDocument[];
  events: AppEvent[];
  // Front desk only
  mdcnNote?: string | null;
  applicant?: { email: string; phone: string; accountName: string };
}

export interface ApplicationResponse {
  application: DoctorApplication | null;
  ninCheckAvailable: boolean;
  ninSandbox: boolean;
  /** The NIN check is a built-in demo: no real NIMC lookup */
  ninDemo?: boolean;
  /** Doctors take a selfie that's matched to their NIN photo */
  selfieRequired?: boolean;
}

export const DOCUMENTS: { kind: string; label: string; hint: string; required: boolean }[] = [
  {
    kind: "MDCN_REGISTRATION",
    label: "MDCN registration certificate",
    hint: "Your full (or provisional) registration certificate from the Medical and Dental Council of Nigeria.",
    required: true,
  },
  {
    kind: "PRACTISING_LICENCE",
    label: "Current practising licence",
    hint: "This year's annual practising licence. It must not have expired.",
    required: true,
  },
  {
    kind: "MEDICAL_DEGREE",
    label: "Medical degree",
    hint: "MBBS, BDS or equivalent.",
    required: true,
  },
  {
    kind: "PHOTO",
    label: "Passport photograph",
    hint: "A clear, recent photo of your face. Patients don't see this; it's for checking your ID.",
    required: true,
  },
  {
    kind: "SPECIALIST_CERT",
    label: "Specialist or fellowship certificate",
    hint: "If you're listing a speciality: FWACS, FMCOG, FWACP or similar.",
    required: false,
  },
];

export const REGISTRATION_LABELS: Record<string, string> = {
  FULL: "Full registration",
  PROVISIONAL: "Provisional (house officer)",
  SPECIALIST: "Specialist register",
};

export const STATUS_LABELS: Record<ApplicationStatus, string> = {
  draft: "Not sent yet",
  submitted: "Being reviewed",
  needs_changes: "Changes needed",
  approved: "Approved",
  rejected: "Not approved",
};

export const EVENT_LABELS: Record<string, string> = {
  started: "Application started",
  uploaded: "Uploaded",
  nin_checked: "NIN checked",
  submitted: "Sent for review",
  mdcn_verified: "MDCN registration and licence confirmed",
  nin_verified_manually: "NIN confirmed by the front desk",
  changes_requested: "Changes requested",
  approved: "Approved",
  rejected: "Not approved",
  document_viewed: "Document opened by the front desk",
};

export const fileSize = (bytes: number) =>
  bytes < 1024 * 1024 ? `${Math.max(1, Math.round(bytes / 1024))} KB` : `${(bytes / 1024 / 1024).toFixed(1)} MB`;

export const NIN_LABELS: Record<NinStatus, string> = {
  not_checked: "NIN not checked",
  matched: "NIN matched",
  mismatch: "NIN doesn't match",
  not_found: "NIN not found",
  verified_manually: "NIN confirmed by hand",
};
export const STATUS_BADGE: Record<ApplicationStatus, string> = {
  draft: "badge-completed",
  submitted: "badge-pending",
  needs_changes: "badge-pending",
  approved: "badge-confirmed",
  rejected: "badge-cancelled",
};

