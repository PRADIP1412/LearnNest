import mongoose from 'mongoose';
import { ActivityLog } from '../../models/ActivityLog.js';
import {
  buildPaginationMeta,
  parsePagination,
} from '../../utils/pagination.js';

export async function listActivityLogs(query = {}) {
  const { page, limit, skip } = parsePagination(query);
  const filter = {};

  if (query.entity) filter.entity = query.entity;
  if (query.action) filter.action = query.action;
  if (query.actorId) filter.actorId = new mongoose.Types.ObjectId(query.actorId);
  if (query.entityId) {
    filter.entityId = mongoose.Types.ObjectId.isValid(query.entityId)
      ? { $in: [query.entityId, new mongoose.Types.ObjectId(query.entityId)] }
      : query.entityId;
  }

  const [logs, total] = await Promise.all([
    ActivityLog.find(filter)
      .populate('actorId', 'name username role')
      .sort({ createdAt: -1 })
      .skip(skip)
      .limit(limit)
      .lean(),
    ActivityLog.countDocuments(filter),
  ]);

  return {
    logs: logs.map((log) => ({
      id: String(log._id),
      action: log.action,
      entity: log.entity,
      entityId: String(log.entityId),
      actor: log.actorId
        ? {
            id: String(log.actorId._id || log.actorId),
            name: log.actorId.name || '',
            username: log.actorId.username || '',
            role: log.actorId.role || '',
          }
        : null,
      before: log.before ?? null,
      after: log.after ?? null,
      createdAt: log.createdAt,
    })),
    meta: buildPaginationMeta({ page, limit, total }),
  };
}
