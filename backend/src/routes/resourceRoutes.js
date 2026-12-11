import { Router } from 'express';
import {
  addResource,
  editResource,
  getResources,
  removeResource,
} from '../controllers/resourceController.js';
import { authenticate, authorizeRoles } from '../middleware/auth.js';

const router = Router();

router.get('/', authenticate, authorizeRoles('admin', 'dispatcher', 'team'), getResources);
router.post('/', authenticate, authorizeRoles('admin', 'dispatcher'), addResource);
router.patch('/:id', authenticate, authorizeRoles('admin', 'dispatcher'), editResource);
router.delete('/:id', authenticate, authorizeRoles('admin', 'dispatcher'), removeResource);

export default router;
