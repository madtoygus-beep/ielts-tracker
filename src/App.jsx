import { Suspense } from 'react'
import { lazy } from './services/lazyPage'
import PageLoadBoundary from './components/PageLoadBoundary'
import SiteAnalytics from './components/SiteAnalytics'
import Landing from './pages/Landing'
import { BrowserRouter, Routes, Route, Navigate, Outlet } from 'react-router-dom'

const StudentSpeakingProvider = lazy(() => import('./components/speaking/StudentSpeakingProvider'))
const StudentAttemptBoundary = lazy(() => import('./components/StudentAttemptBoundary'))

const Login = lazy(() => import('./pages/Login'))
const Signup = lazy(() => import('./pages/Signup'))

const StudentDashboard = lazy(() => import('./pages/StudentDashboard'))
const SelfStudyDashboard = lazy(() => import('./pages/SelfStudyDashboard'))
const SelfStudyExamStart = lazy(() => import('./pages/SelfStudyExamStart'))
const DoSelfStudyReading = lazy(() => import('./pages/DoSelfStudyReading'))
const DoSelfStudyListening = lazy(() => import('./pages/DoSelfStudyListening'))
const DoSelfStudyWriting = lazy(() => import('./pages/DoSelfStudyWriting'))
const DoSelfStudySpeaking = lazy(() => import('./pages/DoSelfStudySpeaking'))
const DoSelfStudyVocabulary = lazy(() => import('./pages/DoSelfStudyVocabulary'))
const SelfStudyManagerDashboard = lazy(() => import('./pages/SelfStudyManagerDashboard'))
const TeacherDashboard = lazy(() => import('./pages/TeacherDashboard'))
const AdminDashboard = lazy(() => import('./pages/AdminDashboard'))

const SpeakingPreview = import.meta.env.DEV ? lazy(() => import('./pages/SpeakingPreview')) : null
const SpeakingLibraryPreview = import.meta.env.DEV ? lazy(() => import('./pages/SpeakingLibraryPreview')) : null
const StudentSpeakingPreview = import.meta.env.DEV ? lazy(() => import('./pages/StudentSpeakingPreview')) : null
const MockSpeakingPreview = import.meta.env.DEV ? lazy(() => import('./pages/MockSpeakingPreview')) : null
const AttemptRestartPreview = import.meta.env.DEV ? lazy(() => import('./pages/AttemptRestartPreview')) : null
const SpeakingWorkspace = lazy(() => import('./pages/SpeakingWorkspace'))

const CreateReading = lazy(() => import('./pages/CreateReading'))
const DoReading = lazy(() => import('./pages/DoReading'))

const CreateWriting = lazy(() => import('./pages/CreateWriting'))
const DoWriting = lazy(() => import('./pages/DoWriting'))

const CreateListening = lazy(() => import('./pages/CreateListening'))
const DoListening = lazy(() => import('./pages/DoListening'))

const CreateMockTest = lazy(() => import('./pages/CreateMockTest'))
const DoMockTest = lazy(() => import('./pages/DoMockTest'))

const CreateVocabulary = lazy(() => import('./pages/CreateVocabulary'))
const DoVocabulary = lazy(() => import('./pages/DoVocabulary'))

const ManageClasses = lazy(() => import('./pages/ManageClasses'))
const TeacherPreview = lazy(() => import('./pages/TeacherPreview'))
const NotFound = lazy(() => import('./pages/NotFound'))

function PageLoader() {
  return (
    <div className="min-h-screen bg-[#faf9f6] flex items-center justify-center px-6">
      <div className="bg-white border border-gray-100 rounded-2xl px-8 py-7 shadow-sm text-center">
        <div className="w-10 h-10 border-4 border-purple-100 border-t-purple-600 rounded-full animate-spin mx-auto mb-4" />

        <p className="text-sm font-medium text-gray-700">
          Loading page...
        </p>

        <p className="text-xs text-gray-400 mt-1">
          Please wait a moment.
        </p>
      </div>
    </div>
  )
}

function App() {
  return (
    <BrowserRouter>
      <PageLoadBoundary>
      <Suspense fallback={<PageLoader />}>
        <Routes>
          <Route path="/" element={<Landing />} />
          <Route path="/login" element={<Login />} />
          <Route path="/signup" element={<Signup />} />

          {/* Keep one library across dashboard and exam navigation without booting
              the signed-in session on public pages. */}
          <Route element={<StudentSpeakingProvider><Outlet /></StudentSpeakingProvider>}>
            <Route path="/student" element={<StudentDashboard />} />
            <Route path="/self-study" element={<SelfStudyDashboard />} />
            {/* P4D interim checkpoint: incomplete individual practice is disabled.
                Preserve the prototype file; direct/bookmarked links return to the protected learner dashboard. */}
            <Route path="/self-study/practice/:masterId" element={<Navigate to="/self-study" replace />} />
            {/* The server decides who may start. New starts stay closed until the pilot setting of that module is on. */}
            <Route path="/self-study/reading/start/:packageId/:masterId" element={<SelfStudyExamStart type="reading" />} />
            <Route path="/self-study/reading/:attemptId" element={<DoSelfStudyReading />} />
            <Route path="/self-study/listening/start/:packageId/:masterId" element={<SelfStudyExamStart type="listening" />} />
            <Route path="/self-study/listening/:attemptId" element={<DoSelfStudyListening />} />
            <Route path="/self-study/writing/start/:packageId/:masterId" element={<SelfStudyExamStart type="writing" />} />
            <Route path="/self-study/writing/:attemptId" element={<DoSelfStudyWriting />} />
            <Route path="/self-study/speaking/start/:packageId/:masterId" element={<SelfStudyExamStart type="speaking" />} />
            <Route path="/self-study/speaking/:attemptId" element={<DoSelfStudySpeaking />} />
            <Route path="/self-study/vocabulary/start/:packageId/:masterId" element={<SelfStudyExamStart type="vocabulary" />} />
            <Route path="/self-study/vocabulary/:attemptId" element={<DoSelfStudyVocabulary />} />
            <Route path="/self-study-manager" element={<SelfStudyManagerDashboard />} />
            <Route path="/teacher" element={<TeacherDashboard />} />
            <Route path="/admin" element={<AdminDashboard />} />

            {import.meta.env.DEV && <Route path="/speaking-preview" element={<SpeakingPreview />} />}
            {import.meta.env.DEV && <Route path="/speaking-library-preview" element={<SpeakingLibraryPreview />} />}
            {import.meta.env.DEV && <Route path="/student-speaking-preview" element={<StudentSpeakingPreview />} />}
            {import.meta.env.DEV && <Route path="/mock-speaking-preview" element={<MockSpeakingPreview />} />}
            {import.meta.env.DEV && <Route path="/attempt-restart-preview" element={<AttemptRestartPreview />} />}
            <Route path="/speaking" element={<SpeakingWorkspace />} />
            <Route path="/create-reading" element={<CreateReading />} />
            <Route path="/edit-reading/:id" element={<CreateReading />} />
            <Route path="/do-reading/:id" element={<StudentAttemptBoundary contentType="reading"><DoReading /></StudentAttemptBoundary>} />

            <Route path="/create-writing" element={<CreateWriting />} />
            <Route path="/edit-writing/:id" element={<CreateWriting />} />
            <Route path="/do-writing/:id" element={<StudentAttemptBoundary contentType="writing"><DoWriting /></StudentAttemptBoundary>} />

            <Route path="/create-listening" element={<CreateListening />} />
            <Route path="/edit-listening/:id" element={<CreateListening />} />
            <Route path="/do-listening/:id" element={<StudentAttemptBoundary contentType="listening"><DoListening /></StudentAttemptBoundary>} />

            <Route path="/create-mock" element={<CreateMockTest />} />
            <Route path="/edit-mock/:id" element={<CreateMockTest />} />
            <Route path="/do-mock/:id" element={<StudentAttemptBoundary contentType="mock"><DoMockTest /></StudentAttemptBoundary>} />

            <Route path="/create-vocabulary" element={<CreateVocabulary />} />
            <Route path="/edit-vocabulary/:id" element={<CreateVocabulary />} />
            <Route path="/do-vocabulary/:id" element={<StudentAttemptBoundary contentType="vocabulary"><DoVocabulary /></StudentAttemptBoundary>} />

            <Route path="/teacher/classes" element={<ManageClasses />} />
            <Route path="/admin/classes" element={<ManageClasses />} />

            <Route
              path="/preview/:type/:id"
              element={<TeacherPreview />}
            />
          </Route>

          <Route path="*" element={<NotFound />} />
        </Routes>
      </Suspense>
      </PageLoadBoundary>
      <SiteAnalytics />
    </BrowserRouter>
  )
}

export default App
