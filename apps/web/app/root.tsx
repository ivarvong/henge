import {
  isRouteErrorResponse,
  Links,
  Meta,
  Outlet,
  Scripts,
  ScrollRestoration,
} from "react-router";

import type { Route } from "./+types/root";
import { SHORT_SHA, DEPLOY_AT } from "./lib/build-info";
import "./app.css";

export function Layout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <head>
        <meta charSet="utf-8" />
        <meta
          name="viewport"
          content="width=device-width, initial-scale=1, viewport-fit=cover"
        />
        {/* Mobile browser chrome — paint the URL bar, status bar, and
            overscroll region in the page background color so the dark
            design extends edge-to-edge instead of butting against
            white system chrome. The hex (#0c0a09) matches the
            rendered bg-stone-950 utility (sampled, not guessed); if
            stone-950 ever changes, this hex must move with it.
            viewport-fit=cover above lets iOS extend the page under
            the rounded screen corners / notch so the theme color
            actually shows there. */}
        <meta name="theme-color" content="#0c0a09" />
        {/* iOS standalone (added to home screen). The translucent
            status bar style lets the page bg paint through under the
            time + battery icons, keeping the same edge-to-edge dark
            field as in Safari. */}
        <meta name="apple-mobile-web-app-capable" content="yes" />
        <meta
          name="apple-mobile-web-app-status-bar-style"
          content="black-translucent"
        />
        <meta name="apple-mobile-web-app-title" content="henge.nyc" />
        {/* Favicon: SVG for modern browsers, PNG fallback for clients
            that prefer raster (Apple Mail / iMessage, Google search),
            apple-touch-icon at 180px for iOS home-screen + share UIs.
            PNGs rendered from the same SVG via @resvg/resvg-wasm. */}
        <link rel="icon" type="image/svg+xml" href="/favicon.svg?v=2" />
        <link rel="icon" type="image/png" sizes="32x32" href="/favicon.png?v=2" />
        <link rel="apple-touch-icon" sizes="180x180" href="/apple-touch-icon.png?v=2" />
        <link rel="icon" type="image/x-icon" href="/favicon.ico?v=2" />
        {/* Crimson Pro mirrors the serif identity of the OG card; loaded
            for the hero hed via the --font-serif theme token. */}
        <link rel="preconnect" href="https://fonts.googleapis.com" />
        <link
          rel="preconnect"
          href="https://fonts.gstatic.com"
          crossOrigin="anonymous"
        />
        <link
          href="https://fonts.googleapis.com/css2?family=Crimson+Pro:wght@400;600;700&display=swap"
          rel="stylesheet"
        />
        <Meta />
        <Links />
      </head>
      <body className="flex min-h-screen flex-col">
        <div className="flex-1">{children}</div>
        <BuildBadge />
        <ScrollRestoration />
        <Scripts />
      </body>
    </html>
  );
}

// Visible build identity. Lets anyone — including the smoke test parsing
// HTML if /health is unreachable — confirm what's deployed. The SHA is
// the data attribute the deploy smoke parses; the visible link points
// at the repo root (commit pages 404 when the deploy SHA isn't pushed
// to GitHub, which is the common case since deploys go straight to
// the edge from a session).
function BuildBadge() {
  return (
    <footer className="mx-auto w-full max-w-2xl px-6 py-6 text-[10px] uppercase tracking-widest text-stone-600">
      <a
        className="hover:text-stone-400"
        href="https://github.com/ivarvong/henge"
        target="_blank"
        rel="noopener noreferrer"
        data-build-sha={SHORT_SHA}
        data-deploy-at={DEPLOY_AT}
      >
        build {SHORT_SHA} · {DEPLOY_AT.slice(0, 16).replace("T", " ")}Z
      </a>
    </footer>
  );
}

export default function App() {
  return <Outlet />;
}

export function ErrorBoundary({ error }: Route.ErrorBoundaryProps) {
  let message = "Oops!";
  let details = "An unexpected error occurred.";
  let stack: string | undefined;

  if (isRouteErrorResponse(error)) {
    message = error.status === 404 ? "404" : "Error";
    details =
      error.status === 404
        ? "The requested page could not be found."
        : error.statusText || details;
  } else if (import.meta.env.DEV && error && error instanceof Error) {
    details = error.message;
    stack = error.stack;
  }

  return (
    <main className="pt-16 p-4 container mx-auto">
      <h1>{message}</h1>
      <p>{details}</p>
      {stack && (
        <pre className="w-full p-4 overflow-x-auto">
          <code>{stack}</code>
        </pre>
      )}
    </main>
  );
}
