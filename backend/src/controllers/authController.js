import bcrypt from 'bcryptjs';
import crypto from 'crypto';
import { createUser, findUserByEmail } from '../services/dataStore.js';
import { signToken } from '../middleware/auth.js';
import { loginSchema, registerSchema } from '../utils/validators.js';

const BCRYPT_COST = 10;
const MAX_BCRYPT_PASSWORD_BYTES = 72;
const DUMMY_PASSWORD_HASH = bcrypt.hashSync(crypto.randomBytes(16).toString('hex'), BCRYPT_COST);

export async function login(req, res, next) {
  try {
    const parsed = loginSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'Invalid credentials format', details: parsed.error.flatten() });
    }

    const { email, password } = parsed.data;
    if (Buffer.byteLength(password, 'utf8') > MAX_BCRYPT_PASSWORD_BYTES) {
      return res.status(400).json({ error: 'Password must not exceed 72 UTF-8 bytes' });
    }

    const user = await findUserByEmail(email);
    const candidateHash = user?.passwordHash || DUMMY_PASSWORD_HASH;
    const isMatch = await bcrypt.compare(password, candidateHash);

    if (!user || !isMatch) {
      return res.status(401).json({ error: 'Invalid email or password' });
    }

    const token = signToken(user);
    return res.json({
      token,
      user: {
        id: user.id,
        name: user.name,
        email: user.email,
        role: user.role,
        teamId: user.teamId || null,
      },
    });
  } catch (err) {
    return next(err);
  }
}

export async function register(req, res, next) {
  try {
    const parsed = registerSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'Validation failed', details: parsed.error.flatten() });
    }

    const { name, email, password } = parsed.data;
    if (Buffer.byteLength(password, 'utf8') > MAX_BCRYPT_PASSWORD_BYTES) {
      return res.status(400).json({ error: 'Validation failed', details: { fieldErrors: { password: ['Password must not exceed 72 UTF-8 bytes'] } } });
    }

    const normalizedEmail = email.trim().toLowerCase();
    const existing = await findUserByEmail(normalizedEmail);
    if (existing) {
      return res.status(409).json({ error: 'Email already registered' });
    }

    const passwordHash = await bcrypt.hash(password, BCRYPT_COST);
    const user = {
      id: `USR-${crypto.randomUUID()}`,
      name,
      email: normalizedEmail,
      role: 'citizen', // Public self-registration only permits citizen role
      teamId: null,
      passwordHash,
    };

    await createUser(user);
    const token = signToken(user);

    return res.status(201).json({
      token,
      user: {
        id: user.id,
        name: user.name,
        email: user.email,
        role: user.role,
        teamId: null,
      },
    });
  } catch (err) {
    return next(err);
  }
}

export async function getMe(req, res) {
  return res.json({ user: req.user });
}
