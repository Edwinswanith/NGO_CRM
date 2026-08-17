import { useEffect, useMemo, useRef, useState } from "react";
import { NavLink, useLocation, useNavigate } from "react-router-dom";
import {
  Bell,
  Briefcase,
  CalendarBlank,
  CalendarDots,
  ChartBar,
  Checks,
  CirclesThreePlus,
  GearSix,
  List,
  MagnifyingGlass,
  Megaphone,
  Network,
  OfficeChair,
  SignOut,
  SidebarSimple,
  SquaresFour,
  UsersThree,
  X,
} from "@phosphor-icons/react";
import { Avatar, IconButton, SearchField } from "./ui.jsx";
import { api } from "../lib/api.js";

const navigation = [
  { to: "/", label: "Overview", icon: SquaresFour, end: true },
  { to: "/organisations", label: "Organisations", icon: OfficeChair },
  { to: "/programmes", label: "Programmes", icon: Checks },
  { to: "/projects", label: "Projects", icon: Briefcase },
  { to: "/my-work", label: "My work", icon: List },
  { to: "/events", label: "Events", icon: CalendarBlank },
  { to: "/campaigns", label: "Campaigns", icon: Megaphone },
  { to: "/network", label: "Network", icon: UsersThree },
  { to: "/membership", label: "Membership", icon: CirclesThreePlus },
  { to: "/outputs", label: "Outputs & evidence", icon: Network },
  { to: "/reports", label: "Reports", icon: ChartBar },
  { to: "/administration", label: "Administration", icon: GearSix },
];
const sidebarPreferenceKey = "connected-growth-sidebar-collapsed";

function savedSidebarPreference() {
  try {
    return localStorage.getItem(sidebarPreferenceKey) === "true";
  } catch {
    return false;
  }
}

function containKeyboardFocus(event, container) {
  if (event.key !== "Tab" || !container) return;
  const focusable = [
    ...container.querySelectorAll(
      'button:not([disabled]), a[href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
    ),
  ].filter((element) => !element.hidden && element.offsetParent !== null);
  if (!focusable.length) return;
  const first = focusable[0];
  const last = focusable.at(-1);
  if (event.shiftKey && document.activeElement === first) {
    event.preventDefault();
    last.focus();
  } else if (!event.shiftKey && document.activeElement === last) {
    event.preventDefault();
    first.focus();
  }
}

export function AppShell({
  children,
  currentUser,
  personas,
  onPersonaChange,
  onLogout,
}) {
  const [mobileOpen, setMobileOpen] = useState(false);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(
    savedSidebarPreference,
  );
  const [searchOpen, setSearchOpen] = useState(false);
  const [notificationsOpen, setNotificationsOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [results, setResults] = useState([]);
  const menuButtonRef = useRef(null);
  const sidebarRef = useRef(null);
  const menuWasOpen = useRef(false);
  const searchButtonRef = useRef(null);
  const searchDialogRef = useRef(null);
  const searchWasOpen = useRef(false);
  const searchReturnTarget = useRef(null);
  const navigate = useNavigate();
  const location = useLocation();

  useEffect(() => setMobileOpen(false), [location.pathname]);
  useEffect(() => {
    if (mobileOpen) {
      menuWasOpen.current = true;
      requestAnimationFrame(() =>
        sidebarRef.current
          ?.querySelector('[aria-label="Close navigation"]')
          ?.focus(),
      );
      return;
    }
    if (menuWasOpen.current) {
      menuWasOpen.current = false;
      menuButtonRef.current?.focus();
    }
  }, [mobileOpen]);
  useEffect(() => {
    if (searchOpen) {
      searchWasOpen.current = true;
      searchReturnTarget.current = document.activeElement;
      requestAnimationFrame(() =>
        searchDialogRef.current?.querySelector("input")?.focus(),
      );
      return;
    }
    if (searchWasOpen.current) {
      searchWasOpen.current = false;
      const target = searchReturnTarget.current;
      if (target?.isConnected && target.offsetParent !== null) target.focus();
      else if (searchButtonRef.current?.offsetParent !== null)
        searchButtonRef.current?.focus();
      else menuButtonRef.current?.focus();
      searchReturnTarget.current = null;
    }
  }, [searchOpen]);
  useEffect(() => {
    const handleShortcut = (event) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        setSearchOpen(true);
      }
      if (event.key !== "Escape") return;
      if (searchOpen) setSearchOpen(false);
      else if (notificationsOpen) setNotificationsOpen(false);
      else if (mobileOpen) setMobileOpen(false);
    };
    window.addEventListener("keydown", handleShortcut);
    return () => window.removeEventListener("keydown", handleShortcut);
  }, [mobileOpen, notificationsOpen, searchOpen]);
  useEffect(() => {
    if (query.trim().length < 2) return setResults([]);
    const timer = setTimeout(
      () =>
        api(`/search?q=${encodeURIComponent(query)}`)
          .then((payload) => setResults(payload.data))
          .catch(() => setResults([])),
      220,
    );
    return () => clearTimeout(timer);
  }, [query]);

  const notificationItems = useMemo(
    () => [
      {
        title: "Evidence review due",
        meta: "CardiaSense · today",
        to: "/outputs",
      },
      {
        title: "Membership renewal at risk",
        meta: "LawDeck AI · 25 days",
        to: "/membership",
      },
      {
        title: "Project dependency blocked",
        meta: "Digital Adoption Clinics",
        to: "/projects/proj-clinics",
      },
    ],
    [],
  );

  const openResult = (result) => {
    const route =
      result.resource === "organisations"
        ? `/organisations/${result._id}`
        : result.resource === "projects"
          ? `/projects/${result._id}`
          : result.resource === "reports"
            ? `/reports/${result._id}`
            : result.resource === "memberships"
              ? `/membership/${result._id}`
              : `/${result.resource === "programmeCases" ? "programmes" : result.resource}`;
    navigate(route);
    setSearchOpen(false);
    setQuery("");
  };

  const updateSidebarPreference = (collapsed) => {
    setSidebarCollapsed(collapsed);
    try {
      localStorage.setItem(sidebarPreferenceKey, String(collapsed));
    } catch {
      // The layout still works when browser storage is unavailable.
    }
  };

  return (
    <div
      className={`app-shell ${sidebarCollapsed ? "app-shell--sidebar-collapsed" : ""}`}
      data-testid="app-shell"
    >
      <button
        ref={menuButtonRef}
        className="mobile-menu-button"
        onClick={() => setMobileOpen(true)}
        aria-label="Open navigation"
        aria-controls="primary-sidebar"
        aria-expanded={mobileOpen}
      >
        <List size={22} />
      </button>
      {mobileOpen && (
        <button
          className="mobile-scrim"
          aria-label="Close navigation"
          tabIndex={-1}
          onClick={() => setMobileOpen(false)}
        />
      )}
      <aside
        id="primary-sidebar"
        ref={sidebarRef}
        className={`sidebar ${mobileOpen ? "sidebar--open" : ""}`}
        role={mobileOpen ? "dialog" : undefined}
        aria-modal={mobileOpen ? "true" : undefined}
        aria-label={mobileOpen ? "Primary navigation" : undefined}
        onKeyDown={(event) =>
          mobileOpen && containKeyboardFocus(event, sidebarRef.current)
        }
      >
        <div className="sidebar-brand">
          <img
            src="/assets/connected-growth-lab-sidebar-light.png"
            alt="Connected Growth Lab — Stronger startups. Stronger UK."
          />
        </div>
        <IconButton
          label="Close navigation"
          className="sidebar-close"
          onClick={() => setMobileOpen(false)}
        >
          <X size={20} />
        </IconButton>
        <nav className="sidebar-nav" aria-label="Primary navigation">
          {navigation.map(({ to, label, icon: Icon, end }) => (
            <NavLink
              key={to}
              to={to}
              end={end}
              className={({ isActive }) =>
                `nav-item ${isActive ? "nav-item--active" : ""}`
              }
            >
              <Icon size={20} weight="regular" />
              <span>{label}</span>
            </NavLink>
          ))}
        </nav>
        <button
          type="button"
          className="sidebar-collapse-button"
          aria-label="Hide side panel"
          aria-controls="primary-sidebar"
          onClick={() => updateSidebarPreference(true)}
        >
          <SidebarSimple size={19} />
          <span>Hide side panel</span>
        </button>
        <div className="persona-switcher">
          <Avatar name={currentUser?.name} />
          <label>
            <span>{currentUser?.name || "Loading user"}</span>
            {personas.length ? (
              <select
                aria-label="Switch test persona"
                value={currentUser?._id || ""}
                onChange={(event) => onPersonaChange(event.target.value)}
              >
                {personas.map((persona) => (
                  <option key={persona._id} value={persona._id}>
                    {persona.roleLabel}
                  </option>
                ))}
              </select>
            ) : (
              <small>{currentUser?.roleLabel || currentUser?.role}</small>
            )}
          </label>
          {onLogout && (
            <button
              className="persona-logout"
              aria-label="Sign out"
              title="Sign out"
              onClick={onLogout}
            >
              <SignOut size={18} />
            </button>
          )}
        </div>
      </aside>
      <div className="app-main">
        <header className="topbar">
          {sidebarCollapsed && (
            <button
              type="button"
              className="sidebar-restore-button"
              aria-label="Show side panel"
              aria-controls="primary-sidebar"
              onClick={() => updateSidebarPreference(false)}
            >
              <SidebarSimple size={19} />
              <span>Show side panel</span>
            </button>
          )}
          <button
            ref={searchButtonRef}
            className="topbar-search"
            aria-label="Search everything"
            onClick={() => setSearchOpen(true)}
          >
            <MagnifyingGlass size={18} />
            <span>Search everything</span>
            <kbd>⌘ K</kbd>
          </button>
          <div className="topbar-actions">
            <span className="topbar-date">
              <CalendarDots size={20} /> Monday, 3 August 2026
            </span>
            <div className="popover-wrap">
              <IconButton
                label="Notifications"
                onClick={() => setNotificationsOpen((value) => !value)}
              >
                <Bell size={22} />
                <i className="notification-dot" />
              </IconButton>
              {notificationsOpen && (
                <div className="notification-popover">
                  <header>
                    <strong>Notifications</strong>
                    <button onClick={() => setNotificationsOpen(false)}>
                      Close
                    </button>
                  </header>
                  {notificationItems.map((item) => (
                    <button
                      key={item.title}
                      onClick={() => {
                        navigate(item.to);
                        setNotificationsOpen(false);
                      }}
                    >
                      <span>{item.title}</span>
                      <small>{item.meta}</small>
                    </button>
                  ))}
                </div>
              )}
            </div>
            <img
              className="good-growth-logo"
              src="/assets/good-growth-uk-header.png"
              alt="Good Growth UK"
            />
          </div>
        </header>
        <main className="page-content">{children}</main>
      </div>

      {searchOpen && (
        <div
          className="search-overlay"
          role="presentation"
          onMouseDown={(event) =>
            event.target === event.currentTarget && setSearchOpen(false)
          }
        >
          <section
            ref={searchDialogRef}
            className="search-dialog"
            role="dialog"
            aria-modal="true"
            aria-label="Search everything"
            onKeyDown={(event) =>
              containKeyboardFocus(event, searchDialogRef.current)
            }
          >
            <header>
              <SearchField
                value={query}
                onChange={setQuery}
                placeholder="Search organisations, projects, tasks, evidence and reports"
              />
              <IconButton
                label="Close search"
                onClick={() => setSearchOpen(false)}
              >
                <X size={20} />
              </IconButton>
            </header>
            <div className="search-results">
              {query.length < 2 && (
                <p className="search-hint">
                  Type at least two characters. Try “CardiaSense”, “evidence” or
                  “report”.
                </p>
              )}
              {query.length >= 2 && results.length === 0 && (
                <p className="search-hint">No matching records found.</p>
              )}
              {results.map((result) => (
                <button
                  key={`${result.resource}-${result._id}`}
                  onClick={() => openResult(result)}
                >
                  <span>
                    <small>{result.resource}</small>
                    <strong>
                      {result.name || result.title || result.code}
                    </strong>
                  </span>
                  <span>{result.status || result.sector || "Open"}</span>
                </button>
              ))}
            </div>
          </section>
        </div>
      )}
    </div>
  );
}
