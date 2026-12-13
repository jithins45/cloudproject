import rateLimit from 'express-rate-limit';

/**
 * Note on serverless / multi-instance deployments (e.g., AWS Lambda):
 * express-rate-limit uses an in-memory MemoryStore by default, which is per-process
 * and not shared across concurrent Lambda containers. Treat these limits as
 * best-effort per-instance protection; use a shared store (Redis/DynamoDB) or
 * API Gateway throttling for globally distributed enforcement.
 */

function getClientIp(req) {
  return req.ip || req.socket?.remoteAddress || 'unknown';
}

export const reportRateLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 minutes
  max: 30, // Limit each IP to 30 emergency reports per 15 min window
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    error: 'Too many emergency reports submitted from this IP. Please call 112 immediately if life-threatening.',
  },
});

export const loginAccountRateLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 minutes
  max: 10, // Limit failed attempts per IP + normalized email
  skipSuccessfulRequests: true,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: (req) => {
    const email = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
    return `login-acct:${getClientIp(req)}:${email}`;
  },
  message: {
    error: 'Too many failed login attempts for this account. Please try again in 15 minutes.',
  },
});

export const loginIpRateLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 minutes
  max: 30, // Broader IP ceiling across accounts without locking out shared NAT offices immediately
  skipSuccessfulRequests: true,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: (req) => `login-ip:${getClientIp(req)}`,
  message: {
    error: 'Too many failed login attempts from this IP. Please try again later.',
  },
});

export const registerRateLimiter = rateLimit({
  windowMs: 60 * 60 * 1000, // 1 hour
  max: 10, // Limit registrations per IP per hour
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: (req) => `register-ip:${getClientIp(req)}`,
  message: {
    error: 'Too many registration attempts from this IP. Please try again later.',
  },
});

export const trackingRateLimiter = rateLimit({
  windowMs: 5 * 60 * 1000, // 5 minutes
  max: 120, // Allows 5s polling (12 req/min = 60 req/5min) with headroom, while capping scraping bursts
  standardHeaders: true,
  legacyHeaders: false,
  skip: (req) => Boolean(req.user && ['admin', 'dispatcher', 'team'].includes(req.user.role)),
  keyGenerator: (req) => `track-ip:${getClientIp(req)}`,
  message: {
    error: 'Too many tracking requests from this IP. Please wait a few moments before refreshing.',
  },
});
