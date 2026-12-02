import React from 'react';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { AuthProvider, useAuth } from './context/AuthContext';
import { LandingPage } from './pages/LandingPage';
import { AuthPage } from './pages/AuthPage';
import { PrivacyPage, TermsPage } from './pages/LegalPages';
import { OverviewPage } from './pages/OverviewPage';
import { PipelinesListPage, RunDetailPage } from './pages/PipelinesPage';
import { DormantPage } from './pages/DormantPage';
import { CustomizationPage } from './pages/CustomizationPage';
import { ProjectsPage } from './pages/ProjectsPage';
import { IntelligencePage } from './pages/IntelligencePage';
import { ModelsPage } from './pages/ModelsPage';
import { ConnectorsPage } from './pages/ConnectorsPage';
import { CalendarPage } from './pages/CalendarPage';
import { NotificationsPage } from './pages/NotificationsPage';
import { SettingsPage } from './pages/SettingsPage';
import { OrganizationPage } from './pages/OrganizationPage';
import { TeammatesPage } from './pages/TeammatesPage';
import { ChatPage } from './pages/ChatPage';
import { ReportsPage } from './pages/ReportsPage';

function Protected({ children }: { children: React.ReactNode }) {
  const { user, loading } = useAuth();
  if (loading) {
    return (
      <div className="grid min-h-screen place-items-center bg-[#FFFFFF] text-[14px] text-[#6B6B6B]">
        Loading workspace...
      </div>
    );
  }
  if (!user) return <Navigate to="/login" replace />;
  return <>{children}</>;
}

function PublicAuth({ defaultMode }: { defaultMode?: 'login' | 'signup' }) {
  const { user, loading } = useAuth();
  if (!loading && user) return <Navigate to="/dashboard" replace />;
  return <AuthPage defaultMode={defaultMode} />;
}

export default function App() {
  return (
    <AuthProvider>
      <BrowserRouter>
        <Routes>
          <Route path="/" element={<LandingPage />} />
          <Route path="/login" element={<PublicAuth defaultMode="login" />} />
          <Route path="/signup" element={<PublicAuth defaultMode="signup" />} />
          <Route path="/reset-password" element={<AuthPage />} />
          <Route path="/privacy" element={<PrivacyPage />} />
          <Route path="/terms" element={<TermsPage />} />

          <Route path="/dashboard" element={<Protected><OverviewPage /></Protected>} />
          <Route path="/pipelines" element={<Protected><PipelinesListPage mode="pipelines" /></Protected>} />
          <Route path="/pipelines/:runId" element={<Protected><RunDetailPage /></Protected>} />
          <Route path="/activity" element={<Protected><PipelinesListPage mode="activity" /></Protected>} />
          <Route path="/dormant" element={<Protected><DormantPage /></Protected>} />
          <Route path="/management" element={<Protected><CustomizationPage mode="management" /></Protected>} />
          <Route path="/customize" element={<Protected><CustomizationPage mode="customize" /></Protected>} />
          <Route path="/intelligence" element={<Protected><IntelligencePage mode="intelligence" /></Protected>} />
          <Route path="/analytics" element={<Protected><IntelligencePage mode="analytics" /></Protected>} />
          <Route path="/models" element={<Protected><ModelsPage /></Protected>} />
          <Route path="/teammates" element={<Protected><TeammatesPage /></Protected>} />
          <Route path="/chat" element={<Protected><ChatPage /></Protected>} />
          <Route path="/projects" element={<Protected><ProjectsPage /></Protected>} />
          <Route path="/reports" element={<Protected><ReportsPage /></Protected>} />
          <Route path="/connectors" element={<Protected><ConnectorsPage /></Protected>} />
          <Route path="/calendar" element={<Protected><CalendarPage /></Protected>} />
          <Route path="/notifications" element={<Protected><NotificationsPage /></Protected>} />
          <Route path="/settings" element={<Protected><SettingsPage /></Protected>} />
          <Route path="/organization" element={<Protected><OrganizationPage /></Protected>} />

          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </BrowserRouter>
    </AuthProvider>
  );
}
