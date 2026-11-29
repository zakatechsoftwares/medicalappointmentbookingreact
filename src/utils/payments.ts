import { api } from "../api";

/** Opens Flutterwave's payment page for a booking. The browser leaves this site. */
export async function startPayment(appointmentId: string) {
  const { link } = await api<{ link: string; txRef: string }>(`/api/appointments/${appointmentId}/pay`, {
    method: "POST",
  });
  window.location.assign(link);
}

const clock = new Intl.DateTimeFormat("en-NG", { hour: "numeric", minute: "2-digit", hour12: true });
/** "3:45 pm" */
export const formatClock = (iso: string) => clock.format(new Date(iso)).toLowerCase();
