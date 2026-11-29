// POST /auth/register and POST /auth/login. Passwords are hashed with bcrypt (never stored in plain text).
import { Router } from 'express';
import bcrypt from 'bcrypt';
import rateLimit from 'express-rate-limit';
import { z } from 'zod';
import { pool } from '../db/pool';
import { HttpError } from '../errors';
import { signToken } from '../middleware/auth';
import { config } from '../config';

const credentials = z.object({
  email: z.string().trim().toLowerCase().email().max(254),
  password: z.string().min(8).max(72), // bcrypt only uses the first 72 bytes
});

export const authRouter = Router();

// Basic brute-force protection: 20 requests / 15 min per IP (relaxed in tests).
authRouter.use(
  rateLimit({ windowMs: 15 * 60 * 1000, limit: config.isTest ? 1000 : 20, standardHeaders: true, legacyHeaders: false }),
);

authRouter.post('/register', async (req, res) => {
  const { email, password } = credentials.parse(req.body);
  const hash = await bcrypt.hash(password, 12);
  try {
    const { rows } = await pool.query(
      'INSERT INTO recruiters (email, password_hash) VALUES ($1, $2) RETURNING id, email',
      [email, hash],
    );
    res.status(201).json({ token: signToken(rows[0].id), recruiter: rows[0] });
  } catch (err: any) {
    if (err.code === '23505') throw new HttpError(409, 'Email already registered');
    throw err;
  }
});

authRouter.post('/login', async (req, res) => {
  const { email, password } = credentials.parse(req.body);
  const { rows } = await pool.query(
    'SELECT id, email, password_hash FROM recruiters WHERE lower(email) = $1',
    [email],
  );
  const user = rows[0];
  // Same error for "no such user" and "wrong password" so attackers can't enumerate emails.
  const ok = user ? await bcrypt.compare(password, user.password_hash) : false;
  if (!ok) throw new HttpError(401, 'Invalid email or password');
  res.json({ token: signToken(user.id), recruiter: { id: user.id, email: user.email } });
});
