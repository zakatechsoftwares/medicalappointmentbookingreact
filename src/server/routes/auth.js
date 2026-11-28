import express from "express";
import bcrypt from "bcryptjs";
import jwt from "jsonwebtoken";
import rateLimit from "express-rate-limit";
import { body, validationResult } from "express-validator";
import { splitName, toPublicUser } from "../utils/mappers.js";
import { requireAuth, sendValidationErrors } from "../middleware/auth.js";

// Nigerian numbers: 0XXXXXXXXXX (11 digits) or +234XXXXXXXXXX
const PHONE_REGEX = /^(\+234\d{10}|0\d{10})$/;

export default function authRouter(config, db) {
  const router = express.Router();
  const auth = requireAuth(config.jwtSecret);

  // Slow down password guessing: 10 attempts per 15 minutes per IP
  const loginLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: config.isProduction ? 10 : 1000,
    standardHeaders: "draft-7",
    legacyHeaders: false,
    message: { error: "Too many attempts. Please wait a few minutes and try again" },
  });

  const signToken = (user) =>
    jwt.sign({ user: { id: user.id } }, config.jwtSecret, {
      expiresIn: config.jwtExpiresIn,
    });

  const profileRules = [
    body("name", "Name should be at least 4 characters").trim().isLength({ min: 4, max: 80 }),
    body("phone", "Enter a valid Nigerian phone number, e.g. 08012345678")
      .trim()
      .matches(PHONE_REGEX),
  ];

  // POST /api/auth/register
  router.post(
    "/register",
    loginLimiter,
    [
      body("email", "Please enter a valid email").isEmail().normalizeEmail(),
      body("password", "Password should be at least 8 characters").isLength({ min: 8, max: 128 }),
      ...profileRules,
    ],
    async (req, res, next) => {
      const result = validationResult(req);
      if (!result.isEmpty()) return sendValidationErrors(res, result);

      try {
        const hash = await bcrypt.hash(req.body.password, 10);
        const { firstName, lastName } = splitName(req.body.name);
        // If the front desk invited this email as a doctor, the account starts as that doctor.
        // One statement, so the invite can't be used twice.
        const { rows } = await db.query(
          `WITH invite AS (
             DELETE FROM booking.doctor_invites WHERE "email" = $1 RETURNING "doctorId"
           )
           INSERT INTO booking.portal_users ("email", "passwordHash", "firstName", "lastName", "phone", "role", "doctorId")
           SELECT $1, $2, $3, $4, $5,
                  CASE WHEN invite."doctorId" IS NULL THEN 'PATIENT' ELSE 'DOCTOR' END::booking."PortalRole",
                  invite."doctorId"
           FROM (SELECT 1) one LEFT JOIN invite ON true
           RETURNING *`,
          [req.body.email, hash, firstName, lastName, req.body.phone]
        );
        return res.status(201).json({ authtoken: signToken(rows[0]), user: toPublicUser(rows[0]) });
      } catch (error) {
        if (error.code === "23505") {
          return res.status(409).json({ error: "An account with this email already exists" });
        }
        return next(error);
      }
    }
  );

  // POST /api/auth/login
  router.post(
    "/login",
    loginLimiter,
    [
      body("email", "Please enter a valid email").isEmail().normalizeEmail(),
      body("password", "Please enter your password").isString().notEmpty(),
    ],
    async (req, res, next) => {
      const result = validationResult(req);
      if (!result.isEmpty()) return sendValidationErrors(res, result);

      try {
        const { rows } = await db.query(`SELECT * FROM booking.portal_users WHERE "email" = $1`, [
          req.body.email,
        ]);
        const user = rows[0];
        const ok = user && (await bcrypt.compare(req.body.password, user.passwordHash));
        if (!ok) {
          return res.status(401).json({ error: "Incorrect email or password" });
        }
        return res.json({ authtoken: signToken(user), user: toPublicUser(user) });
      } catch (error) {
        return next(error);
      }
    }
  );

  // GET /api/auth/me — the logged-in user's profile
  router.get("/me", auth, async (req, res, next) => {
    try {
      const { rows } = await db.query(`SELECT * FROM booking.portal_users WHERE "id" = $1`, [
        req.userId,
      ]);
      if (!rows[0]) return res.status(401).json({ error: "Account no longer exists" });
      return res.json(toPublicUser(rows[0]));
    } catch (error) {
      return next(error);
    }
  });

  // PUT /api/auth/me — update name and phone of the logged-in user
  router.put("/me", auth, profileRules, async (req, res, next) => {
    const result = validationResult(req);
    if (!result.isEmpty()) return sendValidationErrors(res, result);

    try {
      const { firstName, lastName } = splitName(req.body.name);
      const { rows } = await db.query(
        `UPDATE booking.portal_users
         SET "firstName" = $2, "lastName" = $3, "phone" = $4, "updatedAt" = now()
         WHERE "id" = $1
         RETURNING *`,
        [req.userId, firstName, lastName, req.body.phone]
      );
      if (!rows[0]) return res.status(401).json({ error: "Account no longer exists" });
      return res.json(toPublicUser(rows[0]));
    } catch (error) {
      return next(error);
    }
  });

  return router;
}
