import mongoose from 'mongoose';
import { Lecture } from '../models/Lecture.js';
import { AppError } from '../middlewares/errorHandler.js';
import { emitClassEvent, assertLiveAccess, getActualTeacherId } from './liveClass.service.js';
import * as livekit from './livekit.service.js';

function serializePoll(poll, user, { isStaff }) {
  const votes = poll.votes || [];
  const myVoteObj = votes.find((v) => String(v.studentId) === String(user._id));
  const showResults = isStaff || !poll.isOpen;

  const base = {
    id: String(poll._id),
    question: poll.question,
    options: poll.options || [],
    isOpen: Boolean(poll.isOpen),
    myVote: myVoteObj ? myVoteObj.option : null,
  };

  if (showResults) {
    const counts = new Map();
    for (const opt of poll.options || []) counts.set(opt, 0);
    for (const v of votes) {
      counts.set(v.option, (counts.get(v.option) || 0) + 1);
    }
    base.totalVotes = votes.length;
    base.results = (poll.options || []).map((opt) => ({
      option: opt,
      count: counts.get(opt) || 0,
    }));
  }

  return base;
}

export async function listLecturePolls({ lectureId, actor }) {
  const lecture = await Lecture.findById(lectureId).select('batchId subjectId teacherId substituteTeacherId blockedUserIds status polls').lean();
  const perms = await assertLiveAccess(lecture, actor, { allowEnded: true });
  const isStaff = perms.isTeacher || perms.isAdmin;
  return (lecture.polls || []).map((p) => serializePoll(p, actor, { isStaff }));
}

export async function createPoll({ lectureId, question, options, actor }) {
  const lecture = await Lecture.findById(lectureId).lean();
  await assertLiveAccess(lecture, actor, { requireTeacher: true });

  if (lecture.status !== 'live') {
    throw new AppError('Polls can only be created during a live class.', {
      statusCode: 400,
      code: 'CLASS_NOT_LIVE',
    });
  }

  const cleanQ = String(question || '').trim();
  const cleanOpts = [...new Set((options || []).map((o) => String(o || '').trim()).filter(Boolean))];
  if (cleanQ.length < 2 || cleanQ.length > 300) {
    throw new AppError('Poll question must be 2–300 characters.', {
      statusCode: 400,
      code: 'VALIDATION_ERROR',
    });
  }
  if (cleanOpts.length < 2 || cleanOpts.length > 6) {
    throw new AppError('A poll must have between 2 and 6 unique options.', {
      statusCode: 400,
      code: 'VALIDATION_ERROR',
    });
  }

  // Atomic guard: at most ONE open poll per lecture!
  const updated = await Lecture.findOneAndUpdate(
    {
      _id: lecture._id,
      status: 'live',
      polls: { $not: { $elemMatch: { isOpen: true } } },
    },
    {
      $push: {
        polls: {
          question: cleanQ,
          options: cleanOpts,
          isOpen: true,
          votes: [],
        },
      },
    },
    { returnDocument: 'after' }
  ).lean();

  if (!updated) {
    throw new AppError('Close the currently open poll before starting a new one.', {
      statusCode: 409,
      code: 'POLL_ALREADY_OPEN',
    });
  }

  const created = updated.polls[updated.polls.length - 1];
  emitClassEvent(lecture._id, 'poll:update', {
    lectureId: String(lecture._id),
    pollId: String(created._id),
    isOpen: true,
    action: 'opened',
  });

  return serializePoll(created, actor, { isStaff: true });
}

export async function closePoll({ lectureId, pollId, actor }) {
  const lecture = await Lecture.findById(lectureId).lean();
  const isAdmin = actor.role === 'admin';
  const isTeacher = actor.role === 'teacher' && String(actor._id) === getActualTeacherId(lecture);
  if (!lecture) {
    throw new AppError('Lecture not found.', { statusCode: 404, code: 'NOT_FOUND' });
  }
  if (!isTeacher && !isAdmin) {
    throw new AppError('Only the class teacher or admin can close a poll.', {
      statusCode: 403,
      code: 'FORBIDDEN',
    });
  }

  const updated = await Lecture.findOneAndUpdate(
    {
      _id: lecture._id,
      'polls._id': new mongoose.Types.ObjectId(pollId),
    },
    { $set: { 'polls.$.isOpen': false } },
    { returnDocument: 'after' }
  ).lean();

  if (!updated) {
    throw new AppError('Poll not found.', { statusCode: 404, code: 'NOT_FOUND' });
  }

  const target = updated.polls.find((p) => String(p._id) === String(pollId));
  emitClassEvent(lecture._id, 'poll:update', {
    lectureId: String(lecture._id),
    pollId: String(pollId),
    isOpen: false,
    action: 'closed',
  });

  return serializePoll(target, actor, { isStaff: true });
}

/**
 * Atomic single vote per student.
 * Only eligible students who are ACTUALLY IN THE LIVE CLASS can vote.
 */
export async function voteOnPoll({ lectureId, pollId, option, actor }) {
  const lecture = await Lecture.findById(lectureId).lean();
  const perms = await assertLiveAccess(lecture, actor);

  if (!perms.isStudent) {
    throw new AppError('Only students can vote in live polls.', {
      statusCode: 403,
      code: 'FORBIDDEN',
    });
  }
  if (lecture.status !== 'live') {
    throw new AppError('Polls are closed when the class is not live.', {
      statusCode: 400,
      code: 'CLASS_NOT_LIVE',
    });
  }

  // Verify student is actually in the live class (when in livekit mode, confirmed by LiveKit!).
  if (lecture.mode === 'livekit' && lecture.roomName) {
    let participants = [];
    try {
      participants = await livekit.listParticipants(lecture.roomName);
    } catch {
      throw new AppError('Could not verify your live presence right now. Try again shortly.', {
        statusCode: 503,
        code: 'LIVEKIT_UNAVAILABLE',
      });
    }
    const myIdentity = livekit.buildParticipantIdentity('student', actor._id);
    const inRoom = participants.some((p) => p.identity === myIdentity);
    if (!inRoom) {
      throw new AppError('You must be inside the live class to vote.', {
        statusCode: 403,
        code: 'NOT_IN_LIVE_CLASS',
      });
    }
  }

  const poll = (lecture.polls || []).find((p) => String(p._id) === String(pollId));
  if (!poll) {
    throw new AppError('Poll not found.', { statusCode: 404, code: 'NOT_FOUND' });
  }
  if (!poll.isOpen) {
    throw new AppError('This poll is closed.', { statusCode: 400, code: 'POLL_CLOSED' });
  }

  const cleanOpt = String(option || '').trim();
  if (!(poll.options || []).includes(cleanOpt)) {
    throw new AppError('Invalid poll option.', { statusCode: 400, code: 'INVALID_OPTION' });
  }

  // Atomic one-vote-per-student guard!
  const updated = await Lecture.findOneAndUpdate(
    {
      _id: lecture._id,
      status: 'live',
      polls: {
        $elemMatch: {
          _id: new mongoose.Types.ObjectId(pollId),
          isOpen: true,
          'votes.studentId': { $ne: actor._id },
        },
      },
    },
    {
      $push: {
        'polls.$.votes': {
          studentId: actor._id,
          option: cleanOpt,
        },
      },
    },
    { returnDocument: 'after' }
  ).lean();

  if (!updated) {
    throw new AppError('You have already voted or this poll has closed.', {
      statusCode: 409,
      code: 'ALREADY_VOTED_OR_CLOSED',
    });
  }

  emitClassEvent(lecture._id, 'poll:update', {
    lectureId: String(lecture._id),
    pollId: String(pollId),
    isOpen: true,
    action: 'voted',
  });

  const afterPoll = updated.polls.find((p) => String(p._id) === String(pollId));
  // Student NEVER sees live counts while poll is open!
  return serializePoll(afterPoll, actor, { isStaff: false });
}
