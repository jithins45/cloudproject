import { Router } from 'express';
import { getMe, login, register } from '../controllers/authController.js';
import { authenticate, requireJwtConfigured } from '../middleware/auth.js';
import {
  loginAccountRateLimiter,
  loginIpRateLimiter,
  registerRateLimiter,
} from '../middleware/rateLimit.js';

const router = Router();

router.post('/login', loginIpRateLimiter, loginAccountRateLimiter, requireJwtConfigured, login);
router.post('/register', registerRateLimiter, requireJwtConfigured, register);
router.get('/me', authenticate, getMe);

export default router;
