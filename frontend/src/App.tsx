import { useEffect } from "react";
import { Routes, Route, useLocation, useNavigate } from "react-router-dom";

import ProtectedRoute from "./ProtectedRoute";

import Welcome from "./pages/Welcome";
import Signup from "./pages/Signup";
import Login from "./pages/Login";
import Chat from "./pages/Chat";
import Profile from "./pages/Profile";
import PublicProfile from "./pages/PublicProfile";
import Settings from "./pages/Settings";
import ForgotPassword from "./pages/ForgotPassword";
import ResetPassword from "./pages/ResetPassword"; // ✅ ADD
import { Terms, Privacy, Refund } from "./pages/Legal";

import { SocketProvider } from "./lib/socketContext";
import { applySettings } from "./lib/settings";
import AlertsHost from "./components/AlertsHost";
import PhotoViewer from "./components/PhotoViewer";

// Pages where back should send the Android app to the background instead of
// moving to another page.
const ROOT_BACK_PAGES = new Set([
  "/",
  "/chat",
  "/login",
  "/signup",
  "/forgot-password",
  "/reset-password",
]);

function App() {
  const navigate = useNavigate();
  const location = useLocation();

  useEffect(() => {
    // Chat wallpaper and other local preferences apply on every page.
    applySettings();
  }, []);

  // Android hardware/gesture back: close overlays first, then go back a page.
  useEffect(() => {
    const onNativeBack = () => {
      const request = new Event("nexa:back-request", { cancelable: true });
      if (!window.dispatchEvent(request)) return;

      if (!ROOT_BACK_PAGES.has(location.pathname)) {
        if (location.key !== "default") {
          navigate(-1);
        } else {
          navigate(localStorage.getItem("user") ? "/chat" : "/", {
            replace: true,
          });
        }
        return;
      }

      const native = (
        window as unknown as { NexaChatNative?: { minimizeApp?: () => void } }
      ).NexaChatNative;

      if (native && typeof native.minimizeApp === "function") {
        native.minimizeApp();
      } else if (window.history.length > 1) {
        window.history.back();
      }
    };

    window.addEventListener("nexa:back", onNativeBack);
    return () => window.removeEventListener("nexa:back", onNativeBack);
  }, [location.pathname, location.key, navigate]);

  return (
    <SocketProvider>
      <Routes>
        <Route path="/" element={<Welcome />} />
        <Route path="/signup" element={<Signup />} />
        <Route path="/login" element={<Login />} />
        <Route
          path="/profile"
          element={
            <ProtectedRoute>
              <Profile />
            </ProtectedRoute>
          }
        />
        <Route
          path="/settings"
          element={
            <ProtectedRoute>
              <Settings />
            </ProtectedRoute>
          }
        />

        {/* 🔥 FORGOT PASSWORD */}
        <Route path="/forgot-password" element={<ForgotPassword />} />

        {/* 🔥 RESET PASSWORD */}
        <Route path="/reset-password" element={<ResetPassword />} />

        {/* ✅ only ONE user profile route */}
        <Route path="/user/:id" element={<PublicProfile />} />

        {/* Legal pages, public so anyone can read them */}
        <Route path="/terms" element={<Terms />} />
        <Route path="/privacy" element={<Privacy />} />
        <Route path="/refund" element={<Refund />} />

        <Route
          path="/chat"
          element={
            <ProtectedRoute>
              <Chat />
            </ProtectedRoute>
          }
        />
      </Routes>

      {/* Global rings + alerts on every logged-in page */}
      <AlertsHost />
      <PhotoViewer />
    </SocketProvider>
  );
}

export default App;