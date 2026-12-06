import { Route, Routes } from 'react-router-dom';
import { ShellNav } from './components/ShellNav';
import { DashboardPage } from './pages/DashboardPage';
import { EditorPage } from './pages/EditorPage';
import { SettingsPage } from './pages/SettingsPage';

export default function App() {
  return (
    <Routes>
      <Route
        path="/"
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
    </Routes>
  );
}
