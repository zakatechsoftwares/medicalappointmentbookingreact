import { Suspense, lazy } from "react";
import {
  BrowserRouter as Router,
  Routes,
  Route,
  Navigate,
} from "react-router-dom";

import AuthProvider from "./components/Routes/AuthProvider.tsx";
import ProtectedRoute from "./components/Routes/ProtectedRoute.tsx";
import Layout from "./components/Layout/Layout.tsx";
import LandingPag from "./components/Landing_Page/LandingPag.tsx";
import Login from "./components/Login/Login.tsx";
import Sign_Up from "./components/Sign_Up/Sign_Up.tsx";
import InstantConsultation from "./InstantConsultationBooking/InstantConsultation.tsx";
import MyAppointments from "./components/MyAppointments/MyAppointments.tsx";
import Reviews from "./components/ReviewForm/Reviews.tsx";
import ProfileCard from "./components/ProfileCard/ProfileCard.tsx";
// The PDF library is large, so the report pages load only when opened
const ReportsLayout = lazy(
  () => import("./components/ReportsLayout/ReportsLayout.tsx"),
);
// Video calls and the clinic desk load only when opened
const VisitPage = lazy(() => import("./components/Video/VisitPage.tsx"));
const ClinicDesk = lazy(() => import("./components/Clinic/ClinicDesk.tsx"));
const DoctorAccess = lazy(() => import("./components/Clinic/DoctorAccess.tsx"));
const DoctorApplication = lazy(() => import("./components/DoctorApplication/DoctorApplication.tsx"));
const Applications = lazy(() => import("./components/Clinic/Applications.tsx"));
const ApplicationReview = lazy(() => import("./components/Clinic/ApplicationReview.tsx"));
const NoteEditor = lazy(() => import("./components/Notes/NoteEditor.tsx"));
const VisitSummary = lazy(() => import("./components/Notes/VisitSummary.tsx"));
const VerifyPrescription = lazy(() => import("./components/Notes/VerifyPrescription.tsx"));
const PaymentReturn = lazy(() => import("./components/Payment/PaymentReturn.tsx"));
const DoctorVisitPage = lazy(() => import("./components/Clinic/DoctorVisitPage.tsx"));
const PdfDisplay = lazy(
  () => import("./components/ReportsLayout/ReportPdfDisplay.tsx"),
);

export default function App() {
  return (
    <Router>
      <AuthProvider>
        <Suspense fallback={<div className="spinner" role="status" aria-label="Loading" />}>
          <Routes>
            <Route element={<Layout />}>
              <Route path="/" element={<LandingPag />} />
              {/* Anyone can browse doctors; booking asks them to log in */}
              <Route
                path="/instant-consultation"
                element={<InstantConsultation />}
              />
              <Route path="/login" element={<Login />} />
              <Route path="/sign_up" element={<Sign_Up />} />
              <Route
                path="/appointments"
                element={
                  <ProtectedRoute>
                    <MyAppointments />
                  </ProtectedRoute>
                }
              />
              <Route
                path="/visit/:id"
                element={
                  <ProtectedRoute>
                    <VisitPage />
                  </ProtectedRoute>
                }
              />
              <Route
                path="/clinic"
                element={
                  <ProtectedRoute staffOnly>
                    <ClinicDesk />
                  </ProtectedRoute>
                }
              />
              <Route
                path="/clinic/doctors"
                element={
                  <ProtectedRoute adminOnly>
                    <DoctorAccess />
                  </ProtectedRoute>
                }
              />
              <Route
                path="/clinic/notes/:id"
                element={
                  <ProtectedRoute staffOnly>
                    <NoteEditor />
                  </ProtectedRoute>
                }
              />
              <Route
                path="/appointments/:id/summary"
                element={
                  <ProtectedRoute>
                    <VisitSummary />
                  </ProtectedRoute>
                }
              />
              <Route path="/verify/:code" element={<VerifyPrescription />} />
              <Route
                path="/payment/return"
                element={
                  <ProtectedRoute>
                    <PaymentReturn />
                  </ProtectedRoute>
                }
              />
              <Route
                path="/join-as-doctor"
                element={
                  <ProtectedRoute>
                    <DoctorApplication />
                  </ProtectedRoute>
                }
              />
              <Route
                path="/clinic/applications"
                element={
                  <ProtectedRoute adminOnly>
                    <Applications />
                  </ProtectedRoute>
                }
              />
              <Route
                path="/clinic/applications/:id"
                element={
                  <ProtectedRoute adminOnly>
                    <ApplicationReview />
                  </ProtectedRoute>
                }
              />
              <Route
                path="/clinic/visit/:id"
                element={
                  <ProtectedRoute staffOnly>
                    <DoctorVisitPage />
                  </ProtectedRoute>
                }
              />
              <Route
                path="/profile"
                element={
                  <ProtectedRoute>
                    <ProfileCard />
                  </ProtectedRoute>
                }
              />
              <Route
                path="/reviews"
                element={
                  <ProtectedRoute>
                    <Reviews />
                  </ProtectedRoute>
                }
              />
              <Route
                path="/reportlayout"
                element={
                  <ProtectedRoute>
                    <ReportsLayout />
                  </ProtectedRoute>
                }
              />
              <Route
                path="/reportdisplay"
                element={
                  <ProtectedRoute>
                    <PdfDisplay />
                  </ProtectedRoute>
                }
              />
            </Route>
            <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
        </Suspense>
      </AuthProvider>
    </Router>
  );
}
