import { Router } from 'express';
import {
  assignTeamToIncident,
  getIncidentDetail,
  getIncidents,
  getNearestTeamsForIncident,
  getPublicStats,
  reportIncident,
  updateIncidentStatus,
} from '../controllers/incidentController.js';
import { authenticate, authorizeRoles, optionalAuthenticate } from '../middleware/auth.js';
import { reportRateLimiter } from '../middleware/rateLimit.js';

const router = Router();

// Public citizen routes
router.post('/', reportRateLimiter, reportIncident);
router.get('/public-stats', getPublicStats);
router.get('/:id', optionalAuthenticate, getIncidentDetail);

// Protected staff routes
router.get('/', authenticate, authorizeRoles('admin', 'dispatcher', 'team'), getIncidents);
router.get('/:id/nearest-teams', authenticate, authorizeRoles('admin', 'dispatcher'), getNearestTeamsForIncident);
router.post('/:id/assign', authenticate, authorizeRoles('admin', 'dispatcher'), assignTeamToIncident);
router.patch('/:id/status', authenticate, authorizeRoles('admin', 'dispatcher', 'team'), updateIncidentStatus);

export default router;
