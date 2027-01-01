/**
 * Single source of truth for XP weights, badge rules, and competition rules (FE2).
 *
 * Rules:
 * - XP totals and badges are ALWAYS calculated dynamically from source records (never stored).
 * - Each eligible piece of work counts once. Zero negative XP.
 * - Any test/quiz/DPP attempt with NO answered question earns NOTHING and unlocks NO badge,
 *   whether submitted manually or automatically.
 * - Voided / notScored work and revision quizzes earn NOTHING.
 * - Score-based XP and badges for tests/daily/DPP appear ONLY after closesAt.
 * - Offline exam XP appears once published.
 * - Attendance XP uses confirmed 'present' records for non-cancelled lectures only.
 * - Assignment XP uses on-time, non-returned submissions (resubmitting on time counts once; late earns 0).
 */

export const XP_RULES = Object.freeze({
  attendancePresent: {
    key: 'attendance_present',
    label: 'Confirmed attendance',
    xp: 5,
    description: 'Attend a scheduled or extra class with confirmed present attendance (cancelled classes do not count).',
  },
  assignmentOnTime: {
    key: 'assignment_on_time',
    label: 'On-time assignment',
    xp: 15,
    description: 'Submit an assignment on or before its deadline (counts once; returned assignments must be resubmitted on time).',
  },
  dailyQuizComplete: {
    key: 'daily_quiz_complete',
    label: 'Daily quiz completed',
    xp: 10,
    description: 'Complete a daily quiz with at least 1 answered question (awarded after the quiz closes; empty attempts earn 0).',
  },
  dppComplete: {
    key: 'dpp_complete',
    label: 'DPP completed',
    xp: 10,
    description: 'Complete a DPP with at least 1 answered question (awarded after it closes; empty attempts earn 0).',
  },
  onlineTestComplete: {
    key: 'online_test_complete',
    label: 'Online test completed',
    xp: 20,
    description: 'Complete an online test with at least 1 answered question (awarded after the test closes; empty attempts earn 0).',
  },
  offlineExamAppeared: {
    key: 'offline_exam_appeared',
    label: 'Offline exam appeared',
    xp: 20,
    description: 'Appear for a published offline exam (absent or unpublished exams earn 0).',
  },
  highScorerBonus: {
    key: 'score_bonus_75',
    label: 'High scorer bonus (75%+)',
    xp: 10,
    minPercent: 75,
    description: 'Score at least 75% on a closed non-voided test, daily quiz, DPP, or published offline exam.',
  },
  topPerformerBonus: {
    key: 'score_bonus_90',
    label: 'Top performer bonus (90%+)',
    xp: 15,
    minPercent: 90,
    description: 'Additional bonus for scoring at least 90% on a closed non-voided test, daily quiz, DPP, or published offline exam (+25 total bonus).',
  },
});

export const XP_RULES_LIST = Object.freeze(Object.values(XP_RULES));

export const BADGE_RULES = Object.freeze([
  {
    key: 'first_steps',
    name: 'First Steps',
    target: 25,
    unit: 'XP',
    description: 'Earn at least 25 total XP.',
  },
  {
    key: 'regular_learner',
    name: 'Regular Learner',
    target: 10,
    unit: 'classes',
    description: 'Attend 10 classes with confirmed present attendance.',
  },
  {
    key: 'attendance_star',
    name: 'Attendance Star',
    target: 50,
    unit: 'classes',
    description: 'Attend 50 classes with confirmed present attendance.',
  },
  {
    key: 'on_time_pro',
    name: 'On-Time Pro',
    target: 5,
    unit: 'assignments',
    description: 'Submit 5 assignments on time.',
  },
  {
    key: 'quiz_streak_7',
    name: '7-Day Quiz Streak',
    target: 7,
    unit: 'days',
    description: 'Reach a daily quiz streak of 7 or more days (empty attempts do not count).',
  },
  {
    key: 'sharp_scorer',
    name: 'Sharp Scorer',
    target: 3,
    unit: 'exams',
    description: 'Score 80% or higher on 3 closed non-voided tests, quizzes, DPPs, or published offline exams (at least 1 answered question).',
  },
  {
    key: 'perfect_score',
    name: 'Perfect Score',
    target: 1,
    unit: 'exam',
    description: 'Score 100% on any closed non-voided test, daily quiz, DPP, or published offline exam (at least 1 answered question).',
  },
  {
    key: 'xp_500',
    name: 'Rising Scholar',
    target: 500,
    unit: 'XP',
    description: 'Earn 500 total XP.',
  },
]);

export const COMPETITION_MAX_DAYS = 366;

export function getPublicGamificationRules() {
  return {
    xpRules: XP_RULES_LIST.map((r) => ({
      key: r.key,
      label: r.label,
      xp: r.xp,
      description: r.description,
    })),
    badges: BADGE_RULES.map((b) => ({
      key: b.key,
      name: b.name,
      target: b.target,
      unit: b.unit,
      description: b.description,
    })),
    notes: [
      'XP and badges are calculated live from verified records and are never stored permanently.',
      'Regrades, voided questions, attendance updates, and assignment returns update totals automatically.',
      'Tests, daily quizzes, and DPPs with no answered questions earn nothing and unlock no badges, whether submitted manually or automatically.',
      'Revision quizzes and unclosed tests do not earn XP or badges.',
    ],
  };
}
