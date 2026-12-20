import { Link, Route, Routes } from 'react-router-dom';
import { ShellNav } from './components/ShellNav';
import { ThemeProvider } from './components/ThemeContext';
import { ToastProvider } from './components/ToastContext';
import { DashboardPage } from './pages/DashboardPage';
import { EditorPage } from './pages/EditorPage';
import { LandingPage } from './pages/LandingPage';
import { SettingsPage } from './pages/SettingsPage';

export default function App() {
  return (
    <ThemeProvider>
    <ToastProvider>
    <Routes>
      <Route path="/" element={<LandingPage />} />
      <Route
        path="/dashboard"
        element={
          <ShellNav active="dashboard">
            <DashboardPage />
          </ShellNav>
        }
      />
      <Route path="/diagrams/:id" element={<EditorPage />} />
      <Route
        path="/settings"
        element={
          <ShellNav active="settings">
            <SettingsPage />
          </ShellNav>
        }
      />
      <Route
        path="*"
        element={
          <ShellNav active="dashboard">
            <main className="max-w-md mx-auto px-6 py-16 text-center">
              <h1 className="text-xl font-semibold">Page not found</h1>
              <p className="text-sm text-slate-500 mt-2">
                The page you were looking for does not exist. It may have been deleted, or the link is wrong.
              </p>
              <Link
                to="/dashboard"
                className="inline-block mt-4 text-sm px-4 py-2 rounded-lg bg-blue-600 text-white hover:bg-blue-700"
              >
                Back to dashboard
              </Link>
            </main>
          </ShellNav>
        }
      />
    </Routes>
    </ToastProvider>
    </ThemeProvider>
  );
}
