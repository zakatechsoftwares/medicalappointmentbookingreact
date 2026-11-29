import React, { useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { useAppSelector } from "../../redux/store";
import { useAuth } from "../../components/Routes/AuthHook";
import { DoctorType, isActiveBooking } from "../../redux/DataType/DataType";
import DoctorAvatar from "../../ui/DoctorAvatar";
import { StarRating } from "../../ui/Stars";
import Sheet from "../../ui/Sheet";
import BookingFlow from "../AppointmentFormIC/AppointmentFormIC";
import { formatDate, formatFullDate, formatFee, formatTime, formatWorkingDays } from "../../utils/format";

/** One doctor in the results list, with the booking sheet behind the button. */
const DoctorCardIC: React.FC<{ doctor: DoctorType }> = ({ doctor }) => {
  const [open, setOpen] = useState(false);
  const navigate = useNavigate();
  const { user } = useAuth();

  const booking = useAppSelector((state) =>
    state.booking.bookings.find((b) => b.doctorId === doctor.id && isActiveBooking(b))
  );

  const startBooking = () => {
    if (!user) {
      navigate("/login", {
        state: { from: `/instant-consultation?speciality=${encodeURIComponent(doctor.speciality)}` },
      });
      return;
    }
    setOpen(true);
  };

  return (
    <div className="doctor-row">
      <DoctorAvatar name={doctor.name} speciality={doctor.speciality} />
      <div>
        <h2 className="doctor-row-name">
          {doctor.name}
          {doctor.verified && (
            <span
              className="verified-tag"
              title={`MDCN ${doctor.mdcnNumber ?? ""} : licence checked, valid to ${doctor.licenceExpiresOn ? formatFullDate(doctor.licenceExpiresOn) : ""}`}
            >
              <svg width="14" height="14" viewBox="0 0 24 24" aria-hidden="true">
                <path d="M12 2 4 5v6c0 5 3.4 9.4 8 11 4.6-1.6 8-6 8-11V5l-8-3Z" fill="currentColor" />
                <path d="m8.5 12 2.5 2.5 4.5-5" stroke="#fff" strokeWidth="2.2" fill="none" strokeLinecap="round" strokeLinejoin="round" />
              </svg>
              MDCN verified
            </span>
          )}
        </h2>
        <p className="doctor-row-spec">{doctor.speciality}</p>
        {doctor.bio && <p className="doctor-row-bio">{doctor.bio}</p>}
        <ul className="doctor-row-facts">
          <li>
            <StarRating value={doctor.ratings} count={doctor.ratingCount} />
          </li>
          <li>{doctor.experience} years' experience</li>
          <li>Consults {formatWorkingDays(doctor.workingDays)}</li>
          <li>
            <strong>{doctor.consultationFee > 0 ? formatFee(doctor.consultationFee) : "Free"}</strong>{" "}
            consultation
          </li>
        </ul>
      </div>

      <div className="doctor-row-action">
        {booking ? (
          <>
            <span className="doctor-row-booked">
              Booked for {formatDate(booking.date)}, {formatTime(booking.timeSlot)}
            </span>
            <Link to="/appointments" className="btn btn-quiet">
              View booking
            </Link>
          </>
        ) : (
          <button type="button" className="btn btn-primary" onClick={startBooking}>
            {user ? "Book appointment" : "Log in to book"}
          </button>
        )}
      </div>

      <Sheet open={open} title="Book an appointment" onClose={() => setOpen(false)}>
        <BookingFlow doctor={doctor} onClose={() => setOpen(false)} />
      </Sheet>
    </div>
  );
};

export default DoctorCardIC;
