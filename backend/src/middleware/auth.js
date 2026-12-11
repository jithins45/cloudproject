import jwt from 'jsonwebtoken';

const MIN_PROD_JWT_SECRET_LENGTH = 32;

export function getJwtSecret() {
  const secret = process.env.JWT_SECRET?.trim();
  if (!secret) {
    throw new Error(
      'JWT_SECRET environment variable is required. Set a private secret in backend/.env for local development or in your deployment environment.'
    );
  }
  if (process.env.NODE_ENV === 'production' && secret.length < MIN_PROD_JWT_SECRET_LENGTH) {
    throw new Error(
      `JWT_SECRET must be at least ${MIN_PROD_JWT_SECRET_LENGTH} characters in production.`
    );
  }
  return secret;
}

export function requireJwtConfigured(req, res, next) {
  getJwtSecret();
  next();
}

export function signToken(user) {
  return jwt.sign(
    {
      sub: user.id,
      email: user.email,
      name: user.name,
      role: user.role,
      teamId: user.teamId || null,
    },
    getJwtSecret(),
    { expiresIn: process.env.JWT_EXPIRES_IN || '12h' }
  );
}

/**
 * Cognito-ready authentication middleware.
 * Validates local JWT (or future Cognito JWKS token if COGNITO_USER_POOL_ID is enabled).
 */
export function authenticate(req, res, next) {
  const header = req.headers.authorization || '';
  if (!header.startsWith('Bearer ')) {
    return res.status(401).json({ error: 'Authentication required' });
  }

  const secret = getJwtSecret();
  const token = header.slice(7).trim();
  try {
    const payload = jwt.verify(token, secret);
    req.user = {
      id: payload.sub,
      email: payload.email,
      name: payload.name,
      role: payload['custom:role'] || payload.role || 'citizen',
      teamId: payload['custom:teamId'] || payload.teamId || null,
    };
    next();
  } catch {
    return res.status(401).json({ error: 'Invalid or expired token' });
  }
}

export function optionalAuthenticate(req, res, next) {
  const header = req.headers.authorization || '';
  if (!header.startsWith('Bearer ')) {
    req.user = null;
    return next();
  }

  const secret = getJwtSecret();
  const token = header.slice(7).trim();
  try {
    const payload = jwt.verify(token, secret);
    req.user = {
      id: payload.sub,
      email: payload.email,
      name: payload.name,
      role: payload['custom:role'] || payload.role || 'citizen',
      teamId: payload['custom:teamId'] || payload.teamId || null,
    };
  } catch {
    req.user = null;
  }
  return next();
}

export function authorizeRoles(...roles) {
  return (req, res, next) => {
    if (!req.user) {
      return res.status(401).json({ error: 'Authentication required' });
    }
    if (!roles.includes(req.user.role)) {
      return res.status(403).json({
        error: `Forbidden: requires role ${roles.join(' or ')}`,
      });
    }
    next();
  };
}
