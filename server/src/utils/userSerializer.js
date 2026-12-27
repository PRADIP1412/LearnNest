export function serializeSelfUser(user) {
  if (!user) return null;

  const base = {
    id: String(user._id),
    role: user.role,
    username: user.username,
    name: user.name,
    email: user.email || '',
    phone: user.phone || '',
    avatar: user.avatar
      ? {
          url: user.avatar.url,
          publicId: user.avatar.publicId,
          type: user.avatar.type || '',
          name: user.avatar.name || '',
          size: user.avatar.size ?? 0,
        }
      : null,
    status: user.status,
    mustChangePassword: Boolean(user.mustChangePassword),
    notificationPrefs: {
      email: user.notificationPrefs?.email ?? true,
      inApp: user.notificationPrefs?.inApp ?? true,
      categories: {
        announcements: user.notificationPrefs?.categories?.announcements ?? true,
        classes: user.notificationPrefs?.categories?.classes ?? true,
        attendance: user.notificationPrefs?.categories?.attendance ?? true,
        study: user.notificationPrefs?.categories?.study ?? true,
        tests: user.notificationPrefs?.categories?.tests ?? true,
        fees: user.notificationPrefs?.categories?.fees ?? true,
        doubts: user.notificationPrefs?.categories?.doubts ?? true,
        chat: user.notificationPrefs?.categories?.chat ?? true,
      },
    },
    createdAt: user.createdAt,
    updatedAt: user.updatedAt,
  };

  if (user.role === 'student' && user.studentProfile) {
    base.studentProfile = {
      admissionNo: user.studentProfile.admissionNo || '',
      dob: user.studentProfile.dob || '',
      gender: user.studentProfile.gender || '',
      address: user.studentProfile.address || '',
      leftOn: user.studentProfile.leftOn || '',
      leftReason: user.studentProfile.leftReason || '',
    };
  }

  if (user.role === 'teacher' && user.teacherProfile) {
    base.teacherProfile = {
      qualification: user.teacherProfile.qualification || '',
      experience: user.teacherProfile.experience || '',
      joinDate: user.teacherProfile.joinDate || '',
      availability: user.teacherProfile.availability || [],
    };
  }

  return base;
}
