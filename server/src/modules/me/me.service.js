import { User } from '../../models/User.js';
import { AppError } from '../../middlewares/errorHandler.js';
import {
  deleteCloudinaryImage,
  verifyUploadedAvatar,
} from '../../utils/cloudinary.js';
import { serializeSelfUser } from '../../utils/userSerializer.js';

export async function getMeProfile(userId) {
  const user = await User.findById(userId).lean();
  if (!user) {
    throw new AppError('Account not found.', { statusCode: 404, code: 'NOT_FOUND' });
  }
  return serializeSelfUser(user);
}

export async function updateMeProfile({ userId, data }) {
  const existing = await User.findById(userId).lean();
  if (!existing) {
    throw new AppError('Account not found.', { statusCode: 404, code: 'NOT_FOUND' });
  }

  // Strictly pick allowed self-service fields only.
  const updates = {};

  if (data.name !== undefined) {
    updates.name = data.name;
  }
  if (data.email !== undefined) {
    updates.email = data.email ? data.email.toLowerCase() : '';
  }
  if (data.phone !== undefined) {
    updates.phone = data.phone;
  }
  if (data.notificationPrefs !== undefined) {
    const prevCats = existing.notificationPrefs?.categories || {};
    const nextCats = data.notificationPrefs.categories || {};
    updates.notificationPrefs = {
      email:
        data.notificationPrefs.email ?? existing.notificationPrefs?.email ?? true,
      inApp:
        data.notificationPrefs.inApp ?? existing.notificationPrefs?.inApp ?? true,
      categories: {
        announcements: nextCats.announcements ?? prevCats.announcements ?? true,
        classes: nextCats.classes ?? prevCats.classes ?? true,
        attendance: nextCats.attendance ?? prevCats.attendance ?? true,
        study: nextCats.study ?? prevCats.study ?? true,
        tests: nextCats.tests ?? prevCats.tests ?? true,
        fees: nextCats.fees ?? prevCats.fees ?? true,
        doubts: nextCats.doubts ?? prevCats.doubts ?? true,
        chat: nextCats.chat ?? prevCats.chat ?? true,
      },
    };
  }

  const oldAvatarPublicId = existing.avatar?.publicId || null;
  let shouldDeleteOldAvatar = false;

  if (data.avatar === null) {
    updates.avatar = null;
    if (oldAvatarPublicId) {
      shouldDeleteOldAvatar = true;
    }
  } else if (data.avatar !== undefined) {
    const verifiedAvatar = await verifyUploadedAvatar({
      publicId: data.avatar.publicId,
      userId,
      originalName: data.avatar.name || 'avatar',
    });
    updates.avatar = verifiedAvatar;
    if (oldAvatarPublicId && oldAvatarPublicId !== verifiedAvatar.publicId) {
      shouldDeleteOldAvatar = true;
    }
  }

  const updated = await User.findByIdAndUpdate(
    userId,
    { $set: updates },
    { returnDocument: 'after', runValidators: true }
  ).lean();

  // Delete previous avatar only after database update succeeds.
  if (shouldDeleteOldAvatar && oldAvatarPublicId) {
    await deleteCloudinaryImage(oldAvatarPublicId);
  }

  return serializeSelfUser(updated);
}
