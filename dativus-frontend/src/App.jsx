import { lazy, Suspense } from 'react';
import { BrowserRouter, Routes, Route, Navigate } from 'react-router-dom';
import LandingPage from './pages/LandingPage';
import LoginPage from './pages/LoginPage';
import RegisterPage from './pages/RegisterPage';
import ChatPage from './pages/ChatPage';
import MyPage from './pages/MyPage';
import TrainingPage from './pages/TrainingPage';
import ProtectedRoute from './components/ProtectedRoute'; // 💡 인가 검문소(방어막) 요원 호출!
import './App.css';

// 그림·SQL 편집기는 무거워서 열 때만 받는다
const ErdEditorPage = lazy(() => import('./pages/ErdEditorPage'));
const PipeEditorPage = lazy(() => import('./pages/PipeEditorPage'));
const PipeListPage = lazy(() => import('./pages/PipeListPage'));
const SqlGymPage = lazy(() => import('./pages/SqlGymPage'));
const MartQuizPage = lazy(() => import('./pages/MartQuizPage'));
const LinkPage = lazy(() => import('./pages/LinkPage'));
const CloudPage = lazy(() => import('./pages/CloudPage'));
const BoardPage = lazy(() => import('./pages/BoardPage'));
const BigPage = lazy(() => import('./pages/BigPage'));
const StreamPage = lazy(() => import('./pages/StreamPage'));
const QualityPage = lazy(() => import('./pages/QualityPage'));
const MartPage = lazy(() => import('./pages/MartPage'));
const ErdListPage = lazy(() => import('./pages/ErdListPage'));

function App() {
  return (
    <BrowserRouter>
      <Routes>
        {/* 🔓 누구나 접근 가능한 일반 공개 구역 */}
        <Route path="/" element={<LandingPage />} />
        <Route path="/login" element={<LoginPage />} />
        <Route path="/register" element={<RegisterPage />} />
        
        {/* 🔒 출입증(토큰)이 있어야만 입장이 허가되는 철통 보안 구역 */}
        <Route 
          path="/chat" 
          element={
            <ProtectedRoute>
              <ChatPage />
            </ProtectedRoute>
          } 
        />
        <Route 
          path="/mypage" 
          element={
            <ProtectedRoute>
              <MyPage />
            </ProtectedRoute>
          } 
        />
        
        <Route path="/training" element={<ProtectedRoute><TrainingPage /></ProtectedRoute>} />

        <Route path="/pipes" element={<ProtectedRoute><Suspense fallback={null}><PipeListPage /></Suspense></ProtectedRoute>} />
        <Route path="/pipes/:id" element={<ProtectedRoute><Suspense fallback={null}><PipeEditorPage /></Suspense></ProtectedRoute>} />
        <Route path="/marts/quiz" element={<ProtectedRoute><Suspense fallback={null}><MartQuizPage /></Suspense></ProtectedRoute>} />
        <Route path="/link" element={<ProtectedRoute><Suspense fallback={null}><LinkPage /></Suspense></ProtectedRoute>} />
        <Route path="/cloud" element={<ProtectedRoute><Suspense fallback={null}><CloudPage /></Suspense></ProtectedRoute>} />
        <Route path="/boards" element={<ProtectedRoute><Suspense fallback={null}><BoardPage /></Suspense></ProtectedRoute>} />
        <Route path="/big" element={<ProtectedRoute><Suspense fallback={null}><BigPage /></Suspense></ProtectedRoute>} />
        <Route path="/stream" element={<ProtectedRoute><Suspense fallback={null}><StreamPage /></Suspense></ProtectedRoute>} />
        <Route path="/quality" element={<ProtectedRoute><Suspense fallback={null}><QualityPage /></Suspense></ProtectedRoute>} />
        <Route path="/marts" element={<ProtectedRoute><Suspense fallback={null}><MartPage /></Suspense></ProtectedRoute>} />
        <Route path="/sql" element={<ProtectedRoute><Suspense fallback={null}><SqlGymPage /></Suspense></ProtectedRoute>} />
        <Route path="/erd" element={<ProtectedRoute><Suspense fallback={null}><ErdListPage /></Suspense></ProtectedRoute>} />
        <Route path="/erd/:id" element={<ProtectedRoute><Suspense fallback={null}><ErdEditorPage /></Suspense></ProtectedRoute>} />

        {/* 🚨 그 외 존재하지 않는 모든 구역은 즉시 로그인 화면으로 이송 */}
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </BrowserRouter>
  );
}

export default App;