import { Suspense, type ReactNode } from "react";
import { createBrowserRouter, Outlet, type RouteObject } from "react-router-dom";
import { LoadingScreen } from "./components/UI";
import { lazyRetry } from "./lib/lazy-retry";
import { HomePage } from "./pages/HomePage";
import { NotFoundPage } from "./pages/NotFoundPage";

const CreateTripPage = lazyRetry(
  () => import("./pages/CreateTripPage").then((m) => ({ default: m.CreateTripPage })),
  "create",
);
const JoinTripPage = lazyRetry(
  () => import("./pages/JoinTripPage").then((m) => ({ default: m.JoinTripPage })),
  "join",
);
const LobbyPage = lazyRetry(
  () => import("./pages/LobbyPage").then((m) => ({ default: m.LobbyPage })),
  "lobby",
);
const LiveTripPage = lazyRetry(
  () => import("./pages/LiveTripPage").then((m) => ({ default: m.LiveTripPage })),
  "trip",
);
const SummaryPage = lazyRetry(
  () => import("./pages/SummaryPage").then((m) => ({ default: m.SummaryPage })),
  "summary",
);
const AdminPage = lazyRetry(
  () => import("./pages/AdminPage").then((m) => ({ default: m.AdminPage })),
  "admin",
);
const DevShowcasePage = lazyRetry(
  () => import("./pages/DevShowcasePage").then((m) => ({ default: m.DevShowcasePage })),
  "dev",
);

function Lazy({ children }: { children: ReactNode }) {
  return <Suspense fallback={<LoadingScreen message="Loading page..." />}>{children}</Suspense>;
}

function RootLayout() {
  return <Outlet />;
}

/** Zero-hook error fallback so even split-HMR hook errors recover cleanly. */
function RouteErrorFallback() {
  return (
    <div className="min-h-[100dvh] flex flex-col items-center justify-center bg-surface-dim p-6 text-center text-on-surface">
      <div className="max-w-sm w-full rounded-[16px] bg-surface p-6 shadow-2 space-y-4 border border-outline">
        <span className="ms text-[44px] text-primary block">refresh</span>
        <h2 className="text-[20px] font-medium">Page needs a quick reload</h2>
        <p className="text-[13px] text-on-surface-muted">
          The app updated in the background. Reload to connect cleanly to your convoy.
        </p>
        <div className="flex flex-col gap-2 pt-1">
          <button
            type="button"
            onClick={() => window.location.reload()}
            className="h-12 w-full rounded-full bg-primary text-on-primary text-[14px] font-medium hover:bg-primary-hover cursor-pointer"
          >
            Reload Trip Mode
          </button>
          <a
            href="/"
            className="inline-flex h-10 w-full items-center justify-center rounded-full text-[13px] font-medium text-primary hover:bg-primary/5"
          >
            Back to Home
          </a>
        </div>
      </div>
    </div>
  );
}

export const routes: RouteObject[] = [
  {
    path: "/",
    element: <RootLayout />,
    errorElement: <RouteErrorFallback />,
    children: [
      { index: true, element: <HomePage /> },
      {
        path: "create",
        element: (
          <Lazy>
            <CreateTripPage />
          </Lazy>
        ),
      },
      {
        path: "join/:code",
        element: (
          <Lazy>
            <JoinTripPage />
          </Lazy>
        ),
      },
      {
        path: "lobby",
        element: (
          <Lazy>
            <LobbyPage />
          </Lazy>
        ),
      },
      {
        path: "trip",
        element: (
          <Lazy>
            <LiveTripPage />
          </Lazy>
        ),
      },
      {
        path: "summary",
        element: (
          <Lazy>
            <SummaryPage />
          </Lazy>
        ),
      },
      {
        path: "admin",
        element: (
          <Lazy>
            <AdminPage />
          </Lazy>
        ),
      },
      {
        path: "dev",
        element: (
          <Lazy>
            <DevShowcasePage />
          </Lazy>
        ),
      },
      { path: "*", element: <NotFoundPage /> },
    ],
  },
];

export function createAppRouter() {
  return createBrowserRouter(routes);
}
