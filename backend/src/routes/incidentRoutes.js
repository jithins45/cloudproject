import { Router } from 'express';
import {
  assignTeamToIncident,
  asyncHandler,
  getIncidentDetail,
  getIncidents,
  getNearestTeamsForIncident,
  getPublicStats,
  reportIncident,
  updateIncidentStatus,
} from '../controllers/incidentController.js';
import { authenticate, authorizeRoles, optionalAuthenticate } from '../middleware/auth.js';
import { reportRateLimiter, trackingRateLimiter } from '../middleware/rateLimit.js';

const router = Router();

// Public citizen routes
router.post('/', reportRateLimiter, asyncHandler(reportIncident));
router.get('/public-stats', asyncHandler(getPublicStats));
router.get('/:id', optionalAuthenticate, trackingRateLimiter, asyncHandler(getIncidentDetail));

// Protected staff routes
router.get('/', authenticate, authorizeRoles('admin', 'dispatcher', 'team'), asyncHandler(getIncidents));
router.get('/:id/nearest-teams', authenticate, authorizeRoles('admin', 'dispatcher'), asyncHandler(getNearestTeamsForIncident));
router.post('/:id/assign', authenticate, authorizeRoles('admin', 'dispatcher'), asyncHandler(assignTeamToIncident));
router.patch('/:id/status', authenticate, authorizeRoles('admin', 'dispatcher', 'team'), asyncHandler(updateIncidentStatus));

export default router;
