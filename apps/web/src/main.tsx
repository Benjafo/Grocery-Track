import "@fontsource-variable/sofia-sans-condensed";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter, Navigate, Route, Routes } from "react-router";
import { RequireAuth } from "./components/RequireAuth";
import { AcceptInvite } from "./pages/AcceptInvite";
import { DevEmails } from "./pages/DevEmails";
import { ForgotPassword } from "./pages/ForgotPassword";
import { Household } from "./pages/Household";
import { Login } from "./pages/Login";
import { Pantry } from "./pages/Pantry";
import { PeriodDetail } from "./pages/PeriodDetail";
import { PeriodNeeds } from "./pages/PeriodNeeds";
import { PeriodShop } from "./pages/PeriodShop";
import { PeriodNew } from "./pages/PeriodNew";
import { Periods } from "./pages/Periods";
import { RecipeDetail } from "./pages/RecipeDetail";
import { RecipeNew } from "./pages/RecipeNew";
import { Recipes } from "./pages/Recipes";
import { ResetPassword } from "./pages/ResetPassword";
import { ScanTest } from "./pages/ScanTest";
import { Signup } from "./pages/Signup";
import { VerifyEmail } from "./pages/VerifyEmail";
import "./styles.css";

const root = document.getElementById("root");
if (!root) throw new Error("Missing #root element");

const queryClient = new QueryClient({
  defaultOptions: { queries: { refetchOnWindowFocus: false } },
});

createRoot(root).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <BrowserRouter>
        <Routes>
          {/* The pantry is the home screen. */}
          <Route path="/" element={<Navigate to="/pantry" replace />} />
          <Route
            path="/pantry"
            element={
              <RequireAuth>
                <Pantry />
              </RequireAuth>
            }
          />
          <Route
            path="/recipes"
            element={
              <RequireAuth>
                <Recipes />
              </RequireAuth>
            }
          />
          <Route
            path="/recipes/new"
            element={
              <RequireAuth>
                <RecipeNew />
              </RequireAuth>
            }
          />
          <Route
            path="/recipes/:id"
            element={
              <RequireAuth>
                <RecipeDetail />
              </RequireAuth>
            }
          />
          <Route
            path="/recipes/:id/edit"
            element={
              <RequireAuth>
                <RecipeDetail editing />
              </RequireAuth>
            }
          />
          <Route
            path="/periods"
            element={
              <RequireAuth>
                <Periods />
              </RequireAuth>
            }
          />
          <Route
            path="/periods/new"
            element={
              <RequireAuth>
                <PeriodNew />
              </RequireAuth>
            }
          />
          <Route
            path="/periods/:id"
            element={
              <RequireAuth>
                <PeriodDetail />
              </RequireAuth>
            }
          />
          <Route
            path="/periods/:id/edit"
            element={
              <RequireAuth>
                <PeriodDetail editing />
              </RequireAuth>
            }
          />
          <Route
            path="/periods/:id/needs"
            element={
              <RequireAuth>
                <PeriodNeeds />
              </RequireAuth>
            }
          />
          <Route
            path="/periods/:id/shop"
            element={
              <RequireAuth>
                <PeriodShop />
              </RequireAuth>
            }
          />
          <Route
            path="/household"
            element={
              <RequireAuth>
                <Household />
              </RequireAuth>
            }
          />
          <Route path="/login" element={<Login />} />
          <Route path="/signup" element={<Signup />} />
          <Route path="/forgot-password" element={<ForgotPassword />} />
          <Route path="/reset-password" element={<ResetPassword />} />
          <Route path="/verify-email" element={<VerifyEmail />} />
          <Route path="/invite/:token" element={<AcceptInvite />} />
          <Route path="/scan-test" element={<ScanTest />} />
          {import.meta.env.DEV && <Route path="/dev/emails" element={<DevEmails />} />}
        </Routes>
      </BrowserRouter>
    </QueryClientProvider>
  </StrictMode>,
);
