import jwt from "jsonwebtoken";
import { isUuid } from "../utils/mappers.js";

/**
 * Requires a valid "Authorization: Bearer <token>" header.
 * The user id is taken from the signed token, never from anything the client sends.
 */
export function requireAuth(jwtSecret) {
  return (req, res, next) => {
    const header = req.headers.authorization || "";
    const [scheme, token] = header.split(" ");
    if (scheme !== "Bearer" || !token) {
      return res.status(401).json({ error: "Please log in to continue" });
    }
    try {
      const payload = jwt.verify(token, jwtSecret);
      if (!isUuid(payload?.user?.id)) throw new Error("bad token payload");
      req.userId = payload.user.id;
      return next();
    } catch {
      return res
        .status(401)
        .json({ error: "Your session has expired. Please log in again" });
    }
  };
}

/**
 * Lets clinic staff through: ADMIN (front desk) and DOCTOR accounts.
 * Sets req.staff = { role, doctorId, name } from the database, not from the token,
 * so taking away someone's access works immediately.
 */
export function requireStaff(db) {
  return async (req, res, next) => {
    try {
      const { rows } = await db.query(
        `SELECT u."role", u."doctorId", u."firstName", u."lastName",
                d."title" AS "doctorTitle", d."firstName" AS "doctorFirstName", d."lastName" AS "doctorLastName"
         FROM booking.portal_users u
         LEFT JOIN booking.doctors d ON d."id" = u."doctorId"
         WHERE u."id" = $1`,
        [req.userId]
      );
      const u = rows[0];
      const isAdmin = u?.role === "ADMIN";
      const isDoctor = u?.role === "DOCTOR" && u.doctorId;
      if (!isAdmin && !isDoctor) {
        return res.status(403).json({ error: "Only clinic staff can do this" });
      }
      req.staff = {
        role: u.role,
        doctorId: isDoctor ? u.doctorId : null,
        name: isDoctor
          ? `${u.doctorTitle} ${u.doctorFirstName} ${u.doctorLastName}`
          : [u.firstName, u.lastName].filter(Boolean).join(" "),
      };
      return next();
    } catch (error) {
      return next(error);
    }
  };
}

/** Sends express-validator errors in one consistent shape. */
export function sendValidationErrors(res, result) {
  return res.status(400).json({
    error: result.array()[0].msg,
    errors: result.array(),
  });
}
