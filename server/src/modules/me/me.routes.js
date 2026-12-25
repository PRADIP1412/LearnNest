import { Router } from 'express';
import { auth } from '../../middlewares/auth.js';
import { validate } from '../../middlewares/validate.js';
import { getMeController, patchMeController } from './me.controller.js';
import { updateMeSchema } from './me.validation.js';

const router = Router();

// Both GET /me and PATCH /me are allowed while mustChangePassword is true.
router.get('/', auth, getMeController);
router.patch('/', auth, validate({ body: updateMeSchema }), patchMeController);

export default router;
