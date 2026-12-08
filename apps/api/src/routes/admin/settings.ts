import { Router } from 'express';
import { z } from 'zod';
import { db } from '../../db.js';
import { getAllSettings, updateSetting } from '../../services/settings.js';
import { validateOvertimeSettingUpdate } from '../../services/overtime.js';
import { validateAttachmentSettingUpdate } from '../../services/attachments.js';
import { createAuditEntry } from '../../services/auditLog.js';
import { requireAuth, requirePasswordChanged, requirePermission, type AuthRequest } from '../../middleware/auth.js';
import { validate } from '../../middleware/validate.js';
import { asyncHandler } from '../../middleware/asyncHandler.js';

export const adminSettingsRouter = Router();

adminSettingsRouter.use(requireAuth);
adminSettingsRouter.use(requirePasswordChanged);

const updateSettingSchema = z.object({
  value: z.string(),
});

// GET / - List all settings
adminSettingsRouter.get('/', requirePermission('settings:read'), asyncHandler(async (_req: AuthRequest, res) => {
  const settings = await getAllSettings();
  return res.status(200).json(settings);
}));

// PATCH /:key - Update setting value
adminSettingsRouter.patch('/:key', requirePermission('settings:update'), validate(updateSettingSchema), asyncHandler(async (req: AuthRequest, res) => {
  const { key } = req.params;
  const { value } = req.body as { value: string };

  if (key.startsWith('overtime.')) {
    const check = await validateOvertimeSettingUpdate(key, value);
    if (!check.ok) {
      return res.status(400).json({
        error: 'validation_error',
        message: check.message,
      });
    }
  } else if (key.startsWith('attachments.')) {
    const check = validateAttachmentSettingUpdate(key, value);
    if (!check.ok) {
      return res.status(400).json({
        error: 'validation_error',
        message: check.message,
      });
    }
  }

  const currentSetting = await db.systemSetting.findUnique({
    where: { key },
  });

  const beforeValue = currentSetting?.value ?? null;

  await updateSetting(key, value, req.user?.username ?? 'admin');

  await createAuditEntry({
    actorUserId: req.user?.id,
    action: 'settings.updated',
    entityType: 'SystemSetting',
    entityId: key,
    ipAddress: req.ip,
    beforeSnapshot: { value: beforeValue },
    afterSnapshot: { value },
  });

  return res.status(200).json({ ok: true, key, value });
}));
