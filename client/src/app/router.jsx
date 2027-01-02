import { lazy, Suspense } from 'react';
import { createBrowserRouter, RouterProvider } from 'react-router-dom';
import { Skeleton } from '../components/ui/Skeleton.jsx';
import AdminLayout from './layouts/AdminLayout.jsx';
import TeacherLayout from './layouts/TeacherLayout.jsx';
import StudentLayout from './layouts/StudentLayout.jsx';
import ParentLayout from './layouts/ParentLayout.jsx';
import AccountantLayout from './layouts/AccountantLayout.jsx';
import {
  GuestOnly,
  RequireAuth,
  RequireRole,
  RoleAwareLayout,
  RoleHomeRedirect,
} from './layouts/RouteGuards.jsx';

const LoginPage = lazy(() => import('../features/auth/pages/LoginPage.jsx'));
const ForgotPasswordPage = lazy(() => import('../features/auth/pages/ForgotPasswordPage.jsx'));
const ResetPasswordPage = lazy(() => import('../features/auth/pages/ResetPasswordPage.jsx'));
const ChangePasswordPage = lazy(() => import('../features/auth/pages/ChangePasswordPage.jsx'));
const ProfilePage = lazy(() => import('../features/auth/pages/ProfilePage.jsx'));

const AdminDashboardPage = lazy(() => import('../features/dashboards/AdminDashboardPage.jsx'));
const UsersListPage = lazy(() => import('../features/users/pages/UsersListPage.jsx'));
const UserCreatePage = lazy(() => import('../features/users/pages/UserCreatePage.jsx'));
const StudentImportPage = lazy(() => import('../features/users/pages/StudentImportPage.jsx'));
const ReportsPage = lazy(() => import('../features/reports/pages/ReportsPage.jsx'));
const UserDetailPage = lazy(() => import('../features/users/pages/UserDetailPage.jsx'));
const ActivityLogsPage = lazy(() => import('../features/activityLogs/pages/ActivityLogsPage.jsx'));
const AcademicsPage = lazy(() => import('../features/academics/pages/AcademicsPage.jsx'));
const SubjectSyllabusPage = lazy(() => import('../features/academics/pages/SubjectSyllabusPage.jsx'));
const SyllabusViewPage = lazy(() => import('../features/academics/pages/SyllabusViewPage.jsx'));
const LearningPathPage = lazy(() => import('../features/academics/pages/LearningPathPage.jsx'));
const BatchesListPage = lazy(() => import('../features/academics/pages/BatchesListPage.jsx'));
const BatchDetailPage = lazy(() => import('../features/academics/pages/BatchDetailPage.jsx'));
const TeacherDashboardPage = lazy(() => import('../features/dashboards/TeacherDashboardPage.jsx'));
const TeacherBatchesPage = lazy(() => import('../features/academics/pages/TeacherBatchesPage.jsx'));
const TeacherBatchDetailPage = lazy(() => import('../features/academics/pages/TeacherBatchDetailPage.jsx'));
const TeacherStudentsPage = lazy(() => import('../features/academics/pages/TeacherStudentsPage.jsx'));
const TeacherStudentDetailPage = lazy(() => import('../features/academics/pages/TeacherStudentDetailPage.jsx'));
const StudentDashboardPage = lazy(() => import('../features/dashboards/StudentDashboardPage.jsx'));
const StudentBatchPage = lazy(() => import('../features/academics/pages/StudentBatchPage.jsx'));
const ParentDashboardPage = lazy(() => import('../features/dashboards/ParentDashboardPage.jsx'));
const AccountantDashboardPage = lazy(() => import('../features/dashboards/AccountantDashboardPage.jsx'));
const SalariesPage = lazy(() => import('../features/salaries/pages/SalariesPage.jsx'));
const TeacherSalaryPage = lazy(() => import('../features/salaries/pages/TeacherSalaryPage.jsx'));
const TeacherPerformancePage = lazy(() => import('../features/teachers/pages/TeacherPerformancePage.jsx'));
const AcademicHistoryPage = lazy(() => import('../features/dashboards/pages/AcademicHistoryPage.jsx'));
const ParentChildrenPage = lazy(() => import('../features/academics/pages/ParentChildrenPage.jsx'));
const CalendarPage = lazy(() => import('../features/schedule/pages/CalendarPage.jsx'));
const TeacherClassesPage = lazy(() => import('../features/schedule/pages/TeacherClassesPage.jsx'));
const TeacherLeavesPage = lazy(() => import('../features/schedule/pages/TeacherLeavesPage.jsx'));
const AdminLeavesPage = lazy(() => import('../features/schedule/pages/AdminLeavesPage.jsx'));
const QuickLogLecturePage = lazy(() => import('../features/schedule/pages/QuickLogLecturePage.jsx'));
const AdminFeesPage = lazy(() => import('../features/fees/pages/AdminFeesPage.jsx'));
const AdminStudentLedgerPage = lazy(() => import('../features/fees/pages/AdminStudentLedgerPage.jsx'));
const StudentFeesPage = lazy(() => import('../features/fees/pages/StudentFeesPage.jsx'));
const ParentFeesPage = lazy(() => import('../features/fees/pages/ParentFeesPage.jsx'));
const AdminAttendancePage = lazy(() => import('../features/attendance/pages/AdminAttendancePage.jsx'));
const TeacherAttendancePage = lazy(() => import('../features/attendance/pages/TeacherAttendancePage.jsx'));
const StudentAttendancePage = lazy(() => import('../features/attendance/pages/StudentAttendancePage.jsx'));
const ParentAttendancePage = lazy(() => import('../features/attendance/pages/ParentAttendancePage.jsx'));
const LiveClassPage = lazy(() => import('../features/live/pages/LiveClassPage.jsx'));
const RecordedLecturesPage = lazy(() => import('../features/live/pages/RecordedLecturesPage.jsx'));
const WatchRecordingPage = lazy(() => import('../features/live/pages/WatchRecordingPage.jsx'));
const MaterialsPage = lazy(() => import('../features/study/pages/MaterialsPage.jsx'));
const AssignmentsPage = lazy(() => import('../features/study/pages/AssignmentsPage.jsx'));
const AssignmentDetailPage = lazy(() => import('../features/study/pages/AssignmentDetailPage.jsx'));
const QuestionBankPage = lazy(() => import('../features/tests/pages/QuestionBankPage.jsx'));
const TestsListPage = lazy(() => import('../features/tests/pages/TestsListPage.jsx'));
const TestPlayerPage = lazy(() => import('../features/tests/pages/TestPlayerPage.jsx'));
const TestReviewPage = lazy(() => import('../features/tests/pages/TestReviewPage.jsx'));
const TestResultsPage = lazy(() => import('../features/tests/pages/TestResultsPage.jsx'));
const SavedQuestionsPage = lazy(() => import('../features/tests/pages/SavedQuestionsPage.jsx'));
const PerformancePage = lazy(() => import('../features/tests/pages/PerformancePage.jsx'));
const DoubtsPage = lazy(() => import('../features/doubts/pages/DoubtsPage.jsx'));
const DoubtDetailPage = lazy(() => import('../features/doubts/pages/DoubtDetailPage.jsx'));
const MessagesPage = lazy(() => import('../features/messages/pages/MessagesPage.jsx'));
const AnnouncementsPage = lazy(() => import('../features/comms/pages/AnnouncementsPage.jsx'));
const NotificationsPage = lazy(() => import('../features/comms/pages/NotificationsPage.jsx'));
const PublicInquiryPage = lazy(() => import('../features/comms/pages/PublicInquiryPage.jsx'));
const PublicAdmissionPage = lazy(() => import('../features/comms/pages/PublicAdmissionPage.jsx'));
const MyTicketsPage = lazy(() => import('../features/comms/pages/MyTicketsPage.jsx'));
const AdminTicketsPage = lazy(() => import('../features/comms/pages/AdminTicketsPage.jsx'));
const AdminSettingsPage = lazy(() => import('../features/comms/pages/AdminSettingsPage.jsx'));
const AdminBackupsPage = lazy(() => import('../features/comms/pages/AdminBackupsPage.jsx'));
const RevisionPage = lazy(() => import('../features/ai/pages/RevisionPage.jsx'));
const AiTutorPage = lazy(() => import('../features/ai/pages/AiTutorPage.jsx'));
const StudentXpPage = lazy(() => import('../features/gamification/pages/StudentXpPage.jsx'));
const CompetitionsPage = lazy(() => import('../features/gamification/pages/CompetitionsPage.jsx'));
const CompetitionDetailPage = lazy(() => import('../features/gamification/pages/CompetitionDetailPage.jsx'));
const PtmPage = lazy(() => import('../features/ptm/pages/PtmPage.jsx'));
const StudentIdCardPage = lazy(() => import('../features/idCard/pages/StudentIdCardPage.jsx'));
const VerifyIdCardPage = lazy(() => import('../features/idCard/pages/VerifyIdCardPage.jsx'));

const NotFoundPage = lazy(() => import('./NotFoundPage.jsx'));

function RouteLoader() {
  return (
    <div className="mx-auto max-w-4xl space-y-4 p-6">
      <Skeleton className="h-9 w-56" />
      <Skeleton className="h-4 w-full max-w-lg" />
      <div className="grid gap-4 pt-2 sm:grid-cols-3">
        <Skeleton className="h-28 rounded-card" />
        <Skeleton className="h-28 rounded-card" />
        <Skeleton className="h-28 rounded-card" />
      </div>
    </div>
  );
}

function LazyPage({ Component }) {
  return (
    <Suspense fallback={<RouteLoader />}>
      <Component />
    </Suspense>
  );
}

const router = createBrowserRouter([
  // Home redirects based on session & role
  { path: '/', element: <RoleHomeRedirect /> },

  // Guest-only auth routes
  {
    element: <GuestOnly />,
    children: [
      { path: '/login', element: <LazyPage Component={LoginPage} /> },
      { path: '/forgot-password', element: <LazyPage Component={ForgotPasswordPage} /> },
    ],
  },

  // Public reset link & public forms (work regardless of session)
  { path: '/reset-password', element: <LazyPage Component={ResetPasswordPage} /> },
  { path: '/inquiry', element: <LazyPage Component={PublicInquiryPage} /> },
  { path: '/admission', element: <LazyPage Component={PublicAdmissionPage} /> },

  // Allowed even while mustChangePassword is true
  {
    element: <RequireAuth allowMustChangePassword />,
    children: [
      { path: '/change-password', element: <LazyPage Component={ChangePasswordPage} /> },
      {
        element: <RoleAwareLayout />,
        children: [
          { path: '/profile', element: <LazyPage Component={ProfilePage} /> },
        ],
      },
    ],
  },

  // Role-protected portals (blocked while mustChangePassword is true)
  {
    element: <RequireAuth />,
    children: [
      {
        element: <RoleAwareLayout />,
        children: [
          { path: '/notifications', element: <LazyPage Component={NotificationsPage} /> },
          {
            element: <RequireRole roles={['admin', 'teacher', 'student', 'parent']} />,
            children: [
              { path: '/syllabus/:id', element: <LazyPage Component={SyllabusViewPage} /> },
              { path: '/teacher/lectures/:id/log', element: <LazyPage Component={QuickLogLecturePage} /> },
              { path: '/live/:id', element: <LazyPage Component={LiveClassPage} /> },
              { path: '/recordings/:id', element: <LazyPage Component={WatchRecordingPage} /> },
              { path: '/assignments/:id', element: <LazyPage Component={AssignmentDetailPage} /> },
              { path: '/tests/:id/take', element: <LazyPage Component={TestPlayerPage} /> },
              { path: '/tests/:id/review', element: <LazyPage Component={TestReviewPage} /> },
              { path: '/tests/:id/results', element: <LazyPage Component={TestResultsPage} /> },
              { path: '/doubts/:id', element: <LazyPage Component={DoubtDetailPage} /> },
              { path: '/messages', element: <LazyPage Component={MessagesPage} /> },
              { path: '/announcements', element: <LazyPage Component={AnnouncementsPage} /> },
              { path: '/tickets', element: <LazyPage Component={MyTicketsPage} /> },
              { path: '/verify-id/:token', element: <LazyPage Component={VerifyIdCardPage} /> },
            ],
          },
        ],
      },
      {
        path: '/admin',
        element: <RequireRole role="admin" />,
        children: [
          {
            element: <AdminLayout />,
            children: [
              { index: true, element: <LazyPage Component={AdminDashboardPage} /> },
              { path: 'users', element: <LazyPage Component={UsersListPage} /> },
              { path: 'users/new', element: <LazyPage Component={UserCreatePage} /> },
              { path: 'users/import', element: <LazyPage Component={StudentImportPage} /> },
              { path: 'users/:id', element: <LazyPage Component={UserDetailPage} /> },
              { path: 'users/:id/history', element: <LazyPage Component={AcademicHistoryPage} /> },
              { path: 'academics', element: <LazyPage Component={AcademicsPage} /> },
              { path: 'subjects/:id/syllabus', element: <LazyPage Component={SubjectSyllabusPage} /> },
              { path: 'batches', element: <LazyPage Component={BatchesListPage} /> },
              { path: 'batches/:id', element: <LazyPage Component={BatchDetailPage} /> },
              { path: 'calendar', element: <LazyPage Component={CalendarPage} /> },
              { path: 'leaves', element: <LazyPage Component={AdminLeavesPage} /> },
              { path: 'ptm', element: <LazyPage Component={PtmPage} /> },
              { path: 'attendance', element: <LazyPage Component={AdminAttendancePage} /> },
              { path: 'recordings', element: <LazyPage Component={RecordedLecturesPage} /> },
              { path: 'materials', element: <LazyPage Component={MaterialsPage} /> },
              { path: 'assignments', element: <LazyPage Component={AssignmentsPage} /> },
              { path: 'questions', element: <LazyPage Component={QuestionBankPage} /> },
              { path: 'tests', element: <LazyPage Component={TestsListPage} /> },
              { path: 'performance', element: <LazyPage Component={PerformancePage} /> },
              { path: 'competitions', element: <LazyPage Component={CompetitionsPage} /> },
              { path: 'competitions/:id', element: <LazyPage Component={CompetitionDetailPage} /> },
              { path: 'history', element: <LazyPage Component={AcademicHistoryPage} /> },
              { path: 'revision', element: <LazyPage Component={RevisionPage} /> },
              { path: 'doubts', element: <LazyPage Component={DoubtsPage} /> },
              { path: 'messages', element: <LazyPage Component={MessagesPage} /> },
              { path: 'announcements', element: <LazyPage Component={AnnouncementsPage} /> },
              { path: 'tickets', element: <LazyPage Component={AdminTicketsPage} /> },
              { path: 'reports', element: <LazyPage Component={ReportsPage} /> },
              { path: 'settings', element: <LazyPage Component={AdminSettingsPage} /> },
              { path: 'backups', element: <LazyPage Component={AdminBackupsPage} /> },
              { path: 'fees', element: <LazyPage Component={AdminFeesPage} /> },
              { path: 'fees/students/:id', element: <LazyPage Component={AdminStudentLedgerPage} /> },
              { path: 'salaries', element: <LazyPage Component={SalariesPage} /> },
              { path: 'teacher-performance', element: <LazyPage Component={TeacherPerformancePage} /> },
              { path: 'activity-logs', element: <LazyPage Component={ActivityLogsPage} /> },
            ],
          },
        ],
      },
      {
        path: '/teacher',
        element: <RequireRole role="teacher" />,
        children: [
          {
            element: <TeacherLayout />,
            children: [
              { index: true, element: <LazyPage Component={TeacherDashboardPage} /> },
              { path: 'batches', element: <LazyPage Component={TeacherBatchesPage} /> },
              { path: 'batches/:id', element: <LazyPage Component={TeacherBatchDetailPage} /> },
              { path: 'classes', element: <LazyPage Component={TeacherClassesPage} /> },
              { path: 'leaves', element: <LazyPage Component={TeacherLeavesPage} /> },
              { path: 'ptm', element: <LazyPage Component={PtmPage} /> },
              { path: 'attendance', element: <LazyPage Component={TeacherAttendancePage} /> },
              { path: 'recordings', element: <LazyPage Component={RecordedLecturesPage} /> },
              { path: 'materials', element: <LazyPage Component={MaterialsPage} /> },
              { path: 'assignments', element: <LazyPage Component={AssignmentsPage} /> },
              { path: 'questions', element: <LazyPage Component={QuestionBankPage} /> },
              { path: 'tests', element: <LazyPage Component={TestsListPage} /> },
              { path: 'performance', element: <LazyPage Component={PerformancePage} /> },
              { path: 'competitions', element: <LazyPage Component={CompetitionsPage} /> },
              { path: 'competitions/:id', element: <LazyPage Component={CompetitionDetailPage} /> },
              { path: 'history', element: <LazyPage Component={AcademicHistoryPage} /> },
              { path: 'revision', element: <LazyPage Component={RevisionPage} /> },
              { path: 'doubts', element: <LazyPage Component={DoubtsPage} /> },
              { path: 'messages', element: <LazyPage Component={MessagesPage} /> },
              { path: 'announcements', element: <LazyPage Component={AnnouncementsPage} /> },
              { path: 'reports', element: <LazyPage Component={ReportsPage} /> },
              { path: 'salary', element: <LazyPage Component={TeacherSalaryPage} /> },
              { path: 'my-performance', element: <LazyPage Component={TeacherPerformancePage} /> },
              { path: 'students', element: <LazyPage Component={TeacherStudentsPage} /> },
              { path: 'students/:id', element: <LazyPage Component={TeacherStudentDetailPage} /> },
              { path: 'students/:id/history', element: <LazyPage Component={AcademicHistoryPage} /> },
            ],
          },
        ],
      },
      {
        path: '/student',
        element: <RequireRole role="student" />,
        children: [
          {
            element: <StudentLayout />,
            children: [
              { index: true, element: <LazyPage Component={StudentDashboardPage} /> },
              { path: 'batch', element: <LazyPage Component={StudentBatchPage} /> },
              { path: 'subjects/:id/path', element: <LazyPage Component={LearningPathPage} /> },
              { path: 'attendance', element: <LazyPage Component={StudentAttendancePage} /> },
              { path: 'recordings', element: <LazyPage Component={RecordedLecturesPage} /> },
              { path: 'materials', element: <LazyPage Component={MaterialsPage} /> },
              { path: 'assignments', element: <LazyPage Component={AssignmentsPage} /> },
              { path: 'tests', element: <LazyPage Component={TestsListPage} /> },
              { path: 'saved-questions', element: <LazyPage Component={SavedQuestionsPage} /> },
              { path: 'performance', element: <LazyPage Component={PerformancePage} /> },
              { path: 'rewards', element: <LazyPage Component={StudentXpPage} /> },
              { path: 'id-card', element: <LazyPage Component={StudentIdCardPage} /> },
              { path: 'competitions', element: <LazyPage Component={CompetitionsPage} /> },
              { path: 'competitions/:id', element: <LazyPage Component={CompetitionDetailPage} /> },
              { path: 'history', element: <LazyPage Component={AcademicHistoryPage} /> },
              { path: 'revision', element: <LazyPage Component={RevisionPage} /> },
              { path: 'ai-tutor', element: <LazyPage Component={AiTutorPage} /> },
              { path: 'doubts', element: <LazyPage Component={DoubtsPage} /> },
              { path: 'messages', element: <LazyPage Component={MessagesPage} /> },
              { path: 'announcements', element: <LazyPage Component={AnnouncementsPage} /> },
              { path: 'fees', element: <LazyPage Component={StudentFeesPage} /> },
            ],
          },
        ],
      },
      {
        path: '/parent',
        element: <RequireRole role="parent" />,
        children: [
          {
            element: <ParentLayout />,
            children: [
              { index: true, element: <LazyPage Component={ParentDashboardPage} /> },
              { path: 'children', element: <LazyPage Component={ParentChildrenPage} /> },
              { path: 'ptm', element: <LazyPage Component={PtmPage} /> },
              { path: 'attendance', element: <LazyPage Component={ParentAttendancePage} /> },
              { path: 'assignments', element: <LazyPage Component={AssignmentsPage} /> },
              { path: 'tests', element: <LazyPage Component={TestsListPage} /> },
              { path: 'performance', element: <LazyPage Component={PerformancePage} /> },
              { path: 'history', element: <LazyPage Component={AcademicHistoryPage} /> },
              { path: 'messages', element: <LazyPage Component={MessagesPage} /> },
              { path: 'announcements', element: <LazyPage Component={AnnouncementsPage} /> },
              { path: 'fees', element: <LazyPage Component={ParentFeesPage} /> },
            ],
          },
        ],
      },
      {
        path: '/accountant',
        element: <RequireRole role="accountant" />,
        children: [
          {
            element: <AccountantLayout />,
            children: [
              { index: true, element: <LazyPage Component={AccountantDashboardPage} /> },
              { path: 'fees', element: <LazyPage Component={AdminFeesPage} /> },
              { path: 'fees/students/:id', element: <LazyPage Component={AdminStudentLedgerPage} /> },
              { path: 'salaries', element: <LazyPage Component={SalariesPage} /> },
            ],
          },
        ],
      },
    ],
  },

  // Catch-all 404
  {
    path: '*',
    element: <LazyPage Component={NotFoundPage} />,
  },
]);

export function AppRouter() {
  return <RouterProvider router={router} />;
}
