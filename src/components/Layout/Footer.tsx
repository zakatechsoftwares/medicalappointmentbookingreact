import { Link } from "react-router-dom";

export default function Footer() {
  return (
    <footer className="site-footer">
      <div className="site-footer-inner">
        <p>
          In an emergency, don't book online. Go to the nearest hospital emergency unit or call
          112.
        </p>
        <nav aria-label="Footer">
          <Link to="/instant-consultation">Find a doctor</Link>
          <Link to="/appointments">My appointments</Link>
          <Link to="/join-as-doctor">Join as a doctor</Link>
        </nav>
        <p className="small muted">Zakatech Health is a product of Zakatech Software Enterprise</p>
      </div>
    </footer>
  );
}
