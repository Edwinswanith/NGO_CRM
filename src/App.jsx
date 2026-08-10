import { lazy, Suspense, useEffect, useState } from "react";
import { BrowserRouter, Navigate, Route, Routes } from "react-router-dom";
import { AppShell } from "./components/AppShell.jsx";
import { LoadingState, Toast } from "./components/ui.jsx";
import { api, getSelectedUserId, setSelectedUserId } from "./lib/api.js";
import {
  entraConfigured,
  loginWithMicrosoft,
  logoutFromMicrosoft,
} from "./lib/auth-client.js";

const loadPage = (loader, name) =>
  lazy(() => loader().then((module) => ({ default: module[name] })));
const DashboardPage = loadPage(
  () => import("./pages/DashboardPage.jsx"),
  "DashboardPage",
);
const OrganisationsPage = loadPage(
  () => import("./pages/OrganisationsPage.jsx"),
  "OrganisationsPage",
);
const OrganisationDetailPage = loadPage(
  () => import("./pages/OrganisationDetailPage.jsx"),
  "OrganisationDetailPage",
);
const ProjectsPage = loadPage(
  () => import("./pages/ProjectsPage.jsx"),
  "ProjectsPage",
);
const ProjectDetailPage = loadPage(
  () => import("./pages/ProjectDetailPage.jsx"),
  "ProjectDetailPage",
);
const MyWorkPage = loadPage(
  () => import("./pages/MyWorkPage.jsx"),
  "MyWorkPage",
);
const MembershipPage = loadPage(
  () => import("./pages/MembershipPages.jsx"),
  "MembershipPage",
);
const MembershipDetailPage = loadPage(
  () => import("./pages/MembershipPages.jsx"),
  "MembershipDetailPage",
);
const ProgrammesPage = loadPage(
  () => import("./pages/EngagementPages.jsx"),
  "ProgrammesPage",
);
const EventsPage = loadPage(
  () => import("./pages/EngagementPages.jsx"),
  "EventsPage",
);
const CampaignsPage = loadPage(
  () => import("./pages/EngagementPages.jsx"),
  "CampaignsPage",
);
const NetworkPage = loadPage(
  () => import("./pages/EngagementPages.jsx"),
  "NetworkPage",
);
const OutputsPage = loadPage(
  () => import("./pages/OutputsReportsPages.jsx"),
  "OutputsPage",
);
const ReportsPage = loadPage(
  () => import("./pages/OutputsReportsPages.jsx"),
  "ReportsPage",
);
const ReportDetailPage = loadPage(
  () => import("./pages/OutputsReportsPages.jsx"),
  "ReportDetailPage",
);
const AdministrationPage = loadPage(
  () => import("./pages/AdministrationPage.jsx"),
  "AdministrationPage",
);
const ContractImportsPage = loadPage(
  () => import("./pages/ContractImportsPage.jsx"),
  "ContractImportsPage",
);
const ContractImportDetailPage = loadPage(
  () => import("./pages/ContractImportsPage.jsx"),
  "ContractImportDetailPage",
);
const EventDetailPage = loadPage(
  () => import("./pages/EventDetailPage.jsx"),
  "EventDetailPage",
);

function Application() {
  const [personas, setPersonas] = useState([]);
  const [currentUser, setCurrentUser] = useState(null);
  const [toast, setToast] = useState(null);
  const [authError, setAuthError] = useState(null);
  useEffect(() => {
    if (entraConfigured) {
      api("/session")
        .then((payload) => setCurrentUser(payload.data))
        .catch((reason) => setAuthError(reason.message));
      return;
    }
    api("/session/personas")
      .then((payload) => {
        setPersonas(payload.data);
        setCurrentUser(
          payload.data.find((item) => item._id === getSelectedUserId()) ||
            payload.data[0],
        );
      })
      .catch((reason) => setAuthError(reason.message));
  }, []);
  useEffect(() => {
    if (!toast) return;
    const timer = setTimeout(() => setToast(null), 4200);
    return () => clearTimeout(timer);
  }, [toast]);
  const switchPersona = (userId) => {
    setSelectedUserId(userId);
    setCurrentUser(personas.find((item) => item._id === userId));
    setToast({
      message: `Switched to ${personas.find((item) => item._id === userId)?.roleLabel}`,
      tone: "positive",
    });
  };
  const showToast = (message, tone = "positive") => setToast({ message, tone });
  const shared = { currentUser, showToast };
  if (entraConfigured && !currentUser) {
    return (
      <main className="auth-gate">
        <img
          src="/assets/connected-growth-lab-sidebar-light.png"
          alt="Connected Growth Lab"
        />
        <div>
          <span className="eyebrow">Secure workspace</span>
          <h1>Sign in to Connected Growth Lab</h1>
          <p>
            Use your organisation Microsoft account to access contracts, project
            delivery and approved reports.
          </p>
          {authError && <p className="auth-gate__error">{authError}</p>}
          <button
            className="button button--primary"
            onClick={loginWithMicrosoft}
          >
            Continue with Microsoft
          </button>
        </div>
      </main>
    );
  }
  return (
    <AppShell
      currentUser={currentUser}
      personas={personas}
      onPersonaChange={switchPersona}
      onLogout={entraConfigured ? logoutFromMicrosoft : null}
    >
      <Suspense fallback={<LoadingState rows={9} />}>
        <Routes>
          <Route path="/" element={<DashboardPage {...shared} />} />
          <Route
            path="/organisations"
            element={<OrganisationsPage {...shared} />}
          />
          <Route
            path="/organisations/:id"
            element={<OrganisationDetailPage {...shared} />}
          />
          <Route path="/programmes" element={<ProgrammesPage {...shared} />} />
          <Route path="/projects" element={<ProjectsPage {...shared} />} />
          <Route
            path="/contract-imports"
            element={<ContractImportsPage {...shared} />}
          />
          <Route
            path="/contract-imports/:id"
            element={<ContractImportDetailPage {...shared} />}
          />
          <Route
            path="/projects/:id"
            element={<ProjectDetailPage {...shared} />}
          />
          <Route path="/my-work" element={<MyWorkPage {...shared} />} />
          <Route path="/events" element={<EventsPage {...shared} />} />
          <Route path="/events/:id" element={<EventDetailPage {...shared} />} />
          <Route path="/campaigns" element={<CampaignsPage {...shared} />} />
          <Route path="/network" element={<NetworkPage {...shared} />} />
          <Route path="/membership" element={<MembershipPage {...shared} />} />
          <Route
            path="/membership/:id"
            element={<MembershipDetailPage {...shared} />}
          />
          <Route path="/outputs" element={<OutputsPage {...shared} />} />
          <Route path="/reports" element={<ReportsPage {...shared} />} />
          <Route
            path="/reports/:id"
            element={<ReportDetailPage {...shared} />}
          />
          <Route
            path="/administration"
            element={<AdministrationPage {...shared} />}
          />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </Suspense>
      <Toast toast={toast} onClose={() => setToast(null)} />
    </AppShell>
  );
}

export function App() {
  return (
    <BrowserRouter>
      <Application />
    </BrowserRouter>
  );
}
