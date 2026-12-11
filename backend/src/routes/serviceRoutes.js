import express, { Router } from 'express';
import {
  getAnalytics,
  getNearbyServices,
  getNotifications,
  handleMockUploadGet,
  handleMockUploadPut,
  requestUploadPresign,
} from '../controllers/serviceController.js';
import { authenticate, authorizeRoles } from '../middleware/auth.js';

const router = Router();

router.get('/services/nearby', getNearbyServices);
router.get('/analytics', authenticate, authorizeRoles('admin', 'dispatcher'), getAnalytics);
router.get('/notifications', authenticate, authorizeRoles('admin', 'dispatcher'), getNotifications);

router.post('/uploads/presign', requestUploadPresign);
router.put(
  '/uploads/mock/:key',
  express.raw({ type: '*/*', limit: '6mb' }),
  handleMockUploadPut
);
router.get('/uploads/mock/:key', handleMockUploadGet);

export default router;
