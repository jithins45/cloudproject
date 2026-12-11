import { Router } from 'express';
import {
  getMyAssignment,
  getTeams,
  updateTeamLocation,
} from '../controllers/teamController.js';
import { authenticate, authorizeRoles } from '../middleware/auth.js';

const router = Router();

router.get('/', authenticate, authorizeRoles('admin', 'dispatcher'), getTeams);
router.get('/my-assignment', authenticate, authorizeRoles('admin', 'dispatcher', 'team'), getMyAssignment);
router.patch('/:id/location', authenticate, authorizeRoles('admin', 'dispatcher', 'team'), updateTeamLocation);

export default router;
