import { useEffect, useMemo, useState } from "react";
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

export function AppShell({ children, currentUser, personas, onPersonaChange }) {
  const [mobileOpen, setMobileOpen] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [notificationsOpen, setNotificationsOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [results, setResults] = useState([]);
  const navigate = useNavigate();
  const location = useLocation();

  useEffect(() => setMobileOpen(false), [location.pathname]);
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

  return (
    <div className="app-shell">
      <button
        className="mobile-menu-button"
        onClick={() => setMobileOpen(true)}
        aria-label="Open navigation"
      >
        <List size={22} />
      </button>
      {mobileOpen && (
        <button
          className="mobile-scrim"
          aria-label="Close navigation"
          onClick={() => setMobileOpen(false)}
        />
      )}
      <aside className={`sidebar ${mobileOpen ? "sidebar--open" : ""}`}>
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
        <div className="persona-switcher">
          <Avatar name={currentUser?.name} />
          <label>
            <span>{currentUser?.name || "Loading user"}</span>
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
          </label>
        </div>
      </aside>
      <div className="app-main">
        <header className="topbar">
          <button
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
            className="search-dialog"
            role="dialog"
            aria-modal="true"
            aria-label="Search everything"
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
