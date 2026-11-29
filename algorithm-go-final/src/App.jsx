import { Routes, Route, Navigate } from 'react-router-dom';
import { AuthProvider } from './context/AuthContext';
import ProtectedRoute from './components/ProtectedRoute';
import LandingPage from './components/LandingPage';
import LoginPage from './components/LoginPage';
import Dashboard from './components/Dashboard';
import TicTacToeArena from './components/TicTacToeArena';
import ChangeMakerArena from './components/ChangeMakerArena';
import AdminDashboard from './components/AdminDashboard';

export default function App() {
  return (
    <AuthProvider>
      <Routes>
        <Route path="/" element={<LandingPage />} />
        <Route path="/login" element={<LoginPage />} />
        <Route
          path="/dashboard"
          element={
            <ProtectedRoute>
              <Dashboard />
            </ProtectedRoute>
          }
        />
        <Route
          path="/arena/tic-tac-toe"
          element={
            <ProtectedRoute>
              <TicTacToeArena />
            </ProtectedRoute>
          }
        />
        <Route
          path="/arena/change-maker"
          element={
            <ProtectedRoute>
              <ChangeMakerArena />
            </ProtectedRoute>
          }
        />
        <Route path="/arena/:gameId" element={<Navigate to="/dashboard" replace />} />
        <Route
          path="/admin"
          element={
            <ProtectedRoute requireAdmin>
              <AdminDashboard />
            </ProtectedRoute>
          }
        />
      </Routes>
    </AuthProvider>
  );
}
