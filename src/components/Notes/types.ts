export interface Medicine {
  drug: string;
  dose: string;
  route: string;
  frequency: string;
  duration: string;
  instructions?: string;
}

export interface ConsultationNote {
  id: string;
  appointmentId: string;
  complaint: string;
  findings: string;
  diagnosis: string;
  plan: string;
  followUp: string;
  medicines: Medicine[];
  signed: boolean;
  signedAt: string | null;
  rxCode: string | null;
  updatedAt: string;
}

export const ROUTES = ["oral", "topical", "inhaled", "injection", "eye drops", "ear drops", "nasal", "rectal", "vaginal", "other"];
export const ROUTE_LABEL: Record<string, string> = { oral: "by mouth" };
export const FREQUENCIES = [
  "Once daily",
  "Twice daily",
  "Three times daily",
  "Four times daily",
  "Every 8 hours",
  "Every 6 hours",
  "At night",
  "When needed",
  "Once",
];

/** "By mouth, twice daily, for 3 days" */
export function howToTake(m: Medicine) {
  const s = [ROUTE_LABEL[m.route] ?? m.route, m.frequency.toLowerCase(), m.duration ? `for ${m.duration}` : ""]
    .filter(Boolean)
    .join(", ");
  return s.charAt(0).toUpperCase() + s.slice(1);
}

export const signedWhen = (iso: string) =>
  new Date(iso).toLocaleString("en-NG", {
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
    timeZone: "Africa/Lagos",
  });
