import { Router } from 'express';
import { getMe, login, register } from '../controllers/authController.js';
import { authenticate, requireJwtConfigured } from '../middleware/auth.js';

const router = Router();

router.post('/login', requireJwtConfigured, login);
router.post('/register', requireJwtConfigured, register);
router.get('/me', authenticate, getMe);

export default router;
