import { useEffect, useState } from "react";
import { Link, useNavigate } from "react-router-dom";

import Navbar from "../components/Navbar";
import Icon from "../components/Icon";
import { api, mediaUrl } from "../lib/api";
import { fileToWallpaper } from "../lib/image";
import { resetSettings, useSettings } from "../lib/settings";
import { clearSession } from "../lib/session";
import { disablePush, enablePush, pushAlreadyEnabled } from "../lib/push";
import type { Wallpaper } from "../lib/settings";
import { PLAN_NAMES, isPaid, myPlan } from "../lib/plan";

/** Shape of GET /api/billing/status. */
type PlanStatus = {
  accountType?: string;
  plan?: string;
  planExpiresAt?: string | null;
  active?: boolean;
  activePlan?: string;
  configured?: boolean;
  prices?: Record<string, number>;
};

/** Only the parts of the Razorpay checkout script this page uses. */
type RazorpayOptions = {
  key: string;
  amount: number;
  currency: string;
  order_id: string;
  name: string;
  description: string;
  handler: (response: RazorpayPayment) => void;
  modal?: { ondismiss?: () => void };
  theme?: { color: string };
};

type RazorpayPayment = {
  razorpay_order_id: string;
  razorpay_payment_id: string;
  razorpay_signature: string;
};

type RazorpayCheckout = new (options: RazorpayOptions) => { open: () => void };

function razorpayCheckout(): RazorpayCheckout | undefined {
  return (window as unknown as { Razorpay?: RazorpayCheckout }).Razorpay;
}

const WALLPAPERS: { id: Wallpaper; label: string; color: string }[] = [
  { id: "default", label: "Default", color: "#ffffff" },
  { id: "mint", label: "Mint", color: "#e7f6ee" },
  { id: "sand", label: "Sand", color: "#fbf4e7" },
  { id: "sky", label: "Sky", color: "#e9f1fd" },
];

function Toggle({
  on,
  onChange,
  label,
  description,
}: {
  on: boolean;
  onChange: (value: boolean) => void;
  label: string;
  description?: string;
}) {
  return (
    <div className="settings-row">
      <div>
        <div className="settings-row-title">{label}</div>
        {description && <div className="settings-row-desc">{description}</div>}
      </div>

      <button
        type="button"
        className="switch"
        data-on={on}
        aria-pressed={on}
        aria-label={label}
        onClick={() => onChange(!on)}
      >
        <span />
      </button>
    </div>
  );
}

export default function Settings() {
  const navigate = useNavigate();
  const userData = (() => {
    try {
      return JSON.parse(localStorage.getItem("user") || "{}");
    } catch {
      return {};
    }
  })();
  const [settings, updateSettings] = useSettings();

  const [showLastSeen, setShowLastSeen] = useState(true);
  const [privacyBusy, setPrivacyBusy] = useState(false);
  const [privacyNote, setPrivacyNote] = useState("");

  const [accountType, setAccountType] = useState(
    userData?.accountType || "personal"
  );
  const [business, setBusiness] = useState({
    businessName: userData?.businessName || "",
    businessCategory: userData?.businessCategory || "",
    businessDescription: userData?.businessDescription || "",
    businessAddress: userData?.businessAddress || "",
    businessWebsite: userData?.businessWebsite || "",
    businessHours: userData?.businessHours || "",
  });
  const [businessBusy, setBusinessBusy] = useState(false);
  const [businessNote, setBusinessNote] = useState("");

  const [planStatus, setPlanStatus] = useState<PlanStatus | null>(null);
  const activePlan = planStatus?.activePlan || myPlan();
  const paid = isPaid();
  const [billingBusy, setBillingBusy] = useState(false);
  const [billingPlan, setBillingPlan] = useState<"pro" | "business" | null>(
    null
  );
  const [billingNote, setBillingNote] = useState("");

  const [pwd, setPwd] = useState({ current: "", next: "", confirm: "" });
  const [pwdBusy, setPwdBusy] = useState(false);
  const [pwdNote, setPwdNote] = useState("");

  const [deletePwd, setDeletePwd] = useState("");
  const [deleteBusy, setDeleteBusy] = useState(false);
  const [deleteNote, setDeleteNote] = useState("");

  const [dataNote, setDataNote] = useState("");

  const [wallpaperBusy, setWallpaperBusy] = useState(false);
  const [wallpaperNote, setWallpaperNote] = useState("");

  const [pushOn, setPushOn] = useState(false);
  const [pushNote, setPushNote] = useState("");

  const avatar = mediaUrl(userData.profilePic);

  useEffect(() => {
    void pushAlreadyEnabled().then(setPushOn);
    // User may come back from the phone notification settings page.
    const refresh = () => {
      void pushAlreadyEnabled().then(setPushOn);
    };
    document.addEventListener("visibilitychange", refresh);
    window.addEventListener("focus", refresh);
    return () => {
      document.removeEventListener("visibilitychange", refresh);
      window.removeEventListener("focus", refresh);
    };
  }, []);

  const toggleBackgroundPush = async (value: boolean) => {
    setPushNote("");

    if (value) {
      const result = await enablePush();
      setPushOn(result.ok);
      if (!result.ok) setPushNote(result.message);
      return;
    }

    await disablePush();
    setPushOn(false);
    setPushNote("Background notifications turned off");
  };

  useEffect(() => {
    if (!userData?.id) return;

    api
      .get(`/api/user/${userData.id}`)
      .then((res) => {
        setShowLastSeen(res.data?.user?.showLastSeen !== false);
        if (res.data?.user?.accountType) {
          setAccountType(res.data.user.accountType);
        }
        setBusiness({
          businessName: res.data?.user?.businessName || "",
          businessCategory: res.data?.user?.businessCategory || "",
          businessDescription: res.data?.user?.businessDescription || "",
          businessAddress: res.data?.user?.businessAddress || "",
          businessWebsite: res.data?.user?.businessWebsite || "",
          businessHours: res.data?.user?.businessHours || "",
        });
      })
      .catch(() => setShowLastSeen(true));

    api
      .get("/api/billing/status")
      .then((res) => setPlanStatus(res.data))
      .catch(() => setPlanStatus(null));

    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const toggleLastSeen = async (value: boolean) => {
    if (privacyBusy) return;

    const previous = showLastSeen;
    setShowLastSeen(value);
    setPrivacyBusy(true);
    setPrivacyNote("");

    try {
      await api.put(`/api/user/update/${userData.id}`, { showLastSeen: value });
      setPrivacyNote(value ? "Last seen is visible to others" : "Last seen is hidden");
    } catch {
      setShowLastSeen(previous);
      setPrivacyNote("Could not save this setting");
    } finally {
      setPrivacyBusy(false);
    }
  };

  const saveBusiness = async () => {
    if (businessBusy) return;

    setBusinessBusy(true);
    setBusinessNote("");

    try {
      const payload: Record<string, string> = { accountType };
      if (accountType === "business") {
        Object.assign(payload, business);
      }

      const res = await api.put(`/api/user/update/${userData.id}`, payload);
      const updatedUser = { ...userData, ...res.data.user };
      localStorage.setItem("user", JSON.stringify(updatedUser));
      setBusinessNote(
        accountType === "business"
          ? "Business profile saved"
          : "Switched to personal account"
      );
    } catch (err) {
      const message =
        (err as { response?: { data?: { message?: string } } })?.response?.data
          ?.message || "Could not save business profile";
      setBusinessNote(message);
    } finally {
      setBusinessBusy(false);
    }
  };

  const loadRazorpayScript = () =>
    new Promise<boolean>((resolve) => {
      if (razorpayCheckout()) return resolve(true);
      const s = document.createElement("script");
      s.src = "https://checkout.razorpay.com/v1/checkout.js";
      s.onload = () => resolve(true);
      s.onerror = () => resolve(false);
      document.body.appendChild(s);
    });

  const upgradePlan = async (plan: "pro" | "business") => {
    if (billingBusy) return;
    setBillingBusy(true);
    setBillingPlan(plan);
    setBillingNote("");

    try {
      const ok = await loadRazorpayScript();
      if (!ok) {
        setBillingNote("Could not load the payment gateway");
        setBillingBusy(false);
        setBillingPlan(null);
        return;
      }

      const orderRes = await api.post("/api/billing/create-order", { plan });
      const { keyId, orderId, amount, currency } = orderRes.data;

      const Razorpay = razorpayCheckout();
      if (!Razorpay) {
        setBillingNote("Could not load the payment gateway");
        setBillingBusy(false);
        setBillingPlan(null);
        return;
      }

      const rzp = new Razorpay({
        key: keyId,
        amount,
        currency,
        name: "NexaChat",
        description: `${plan} plan`,
        order_id: orderId,
        handler: async (response: RazorpayPayment) => {
          try {
            const verifyRes = await api.post("/api/billing/verify", {
              razorpay_order_id: response.razorpay_order_id,
              razorpay_payment_id: response.razorpay_payment_id,
              razorpay_signature: response.razorpay_signature,
              plan,
            });
            const updatedUser = { ...userData, ...verifyRes.data.user };
            localStorage.setItem("user", JSON.stringify(updatedUser));
            setBillingNote("Payment successful. Plan activated.");
            const st = await api.get("/api/billing/status");
            setPlanStatus(st.data);
          } catch {
            setBillingNote("Payment verification failed");
          } finally {
            setBillingBusy(false);
            setBillingPlan(null);
          }
        },
        modal: {
          ondismiss: () => {
            setBillingBusy(false);
            setBillingPlan(null);
          },
        },
        theme: { color: "#0f9d58" },
      });
      rzp.open();
    } catch (err) {
      const message =
        (err as { response?: { data?: { message?: string } } })?.response?.data
          ?.message || "Could not start payment";
      setBillingNote(message);
      setBillingBusy(false);
      setBillingPlan(null);
    }
  };

  const changePassword = async () => {
    if (pwdBusy) return;

    setPwdNote("");

    if (!pwd.current || !pwd.next) {
      setPwdNote("Enter your current and new password");
      return;
    }

    if (pwd.next.length < 6) {
      setPwdNote("New password must be at least 6 characters");
      return;
    }

    if (pwd.next !== pwd.confirm) {
      setPwdNote("New passwords do not match");
      return;
    }

    setPwdBusy(true);

    try {
      await api.post("/api/auth/change-password", {
        currentPassword: pwd.current,
        newPassword: pwd.next,
      });

      setPwd({ current: "", next: "", confirm: "" });
      setPwdNote("Password changed");
    } catch (err) {
      const message =
        (err as { response?: { data?: { message?: string } } })?.response?.data
          ?.message || "Could not change the password";
      setPwdNote(message);
    } finally {
      setPwdBusy(false);
    }
  };

  const deleteAccount = async () => {
    if (deleteBusy) return;

    setDeleteNote("");

    if (!deletePwd) {
      setDeleteNote("Enter your password to delete your account");
      return;
    }

    setDeleteBusy(true);

    try {
      await api.delete("/api/user/account", {
        data: { password: deletePwd },
      });
      clearSession();
      navigate("/login");
    } catch (err) {
      const message =
        (err as { response?: { data?: { message?: string } } })?.response?.data
          ?.message || "Could not delete the account";
      setDeleteNote(message);
    } finally {
      setDeleteBusy(false);
    }
  };

  const pickWallpaper = async (file?: File) => {
    if (!file || wallpaperBusy) return;

    if (!isPaid()) {
      setWallpaperNote("Custom wallpaper is a Pro feature. Upgrade to Pro.");
      return;
    }

    if (!file.type.startsWith("image/")) {
      setWallpaperNote("Please choose an image file");
      return;
    }

    if (file.size > 15 * 1024 * 1024) {
      setWallpaperNote("Photo is too large (max 15 MB)");
      return;
    }

    setWallpaperBusy(true);
    setWallpaperNote("");

    try {
      const dataUrl = await fileToWallpaper(file);
      updateSettings({ wallpaper: "custom", customWallpaper: dataUrl });
      setWallpaperNote("Wallpaper updated");
    } catch {
      setWallpaperNote("Could not use this photo, try another one");
    } finally {
      setWallpaperBusy(false);
    }
  };

  const removeWallpaper = () => {
    updateSettings({ wallpaper: "default", customWallpaper: "" });
    setWallpaperNote("Custom wallpaper removed");
  };

  const clearLocalData = () => {
    resetSettings();
    localStorage.removeItem("nexachat_alerts");
    setDataNote("Local app settings cleared");
  };

  const logout = () => {
    clearSession();
    navigate("/login");
  };

  return (
    <>
      <Navbar />

      <div className="settings-wrap">
        <h2 style={{ margin: "4px 0 2px" }}>Settings</h2>
        <p className="settings-sub">Manage your account, chats and notifications</p>

        {/* Account */}
        <section className="settings-card">
          <h3>Account</h3>

          <div className="settings-profile">
            <div className="settings-avatar">
              {avatar ? <img src={avatar} alt="dp" /> : <Icon name="user" size={26} />}
            </div>

            <div style={{ flex: 1, minWidth: 0 }}>
              <div style={{ fontWeight: 800, fontSize: 16 }}>
                {userData.name || "User"}
              </div>
              <div style={{ fontSize: 13, color: "var(--text-muted)" }}>
                @{userData.username || "username"}
              </div>
              {userData.email && (
                <div style={{ fontSize: 12, color: "var(--text-muted)" }}>
                  {userData.email}
                </div>
              )}
            </div>

            <button className="settings-btn" onClick={() => navigate("/profile")}>
              Edit profile
            </button>
          </div>
        </section>

        {/* Business account */}
        <section className="settings-card">
          <h3>Business account</h3>

          {!paid || activePlan !== "business" ? (
            <div style={{ padding: "6px 0 10px" }}>
              <div className="settings-row-title">Business profile</div>
              <div className="settings-row-desc">
                Business badge on chats and a business profile card with name,
                category, address, website and hours. Buy the Business plan
                below to unlock it.
              </div>
            </div>
          ) : (
            <div style={{ padding: "10px 0 14px" }}>
              <label className="settings-label">Business name</label>
              <input
                className="settings-input"
                value={business.businessName}
                onChange={(e) =>
                  setBusiness({ ...business, businessName: e.target.value })
                }
                placeholder="Your business name"
              />

              <label className="settings-label">Category</label>
              <input
                className="settings-input"
                value={business.businessCategory}
                onChange={(e) =>
                  setBusiness({ ...business, businessCategory: e.target.value })
                }
                placeholder="e.g. Retail, Services, Food"
              />

              <label className="settings-label">Description</label>
              <textarea
                className="settings-input"
                style={{ minHeight: 70, resize: "vertical" }}
                value={business.businessDescription}
                onChange={(e) =>
                  setBusiness({ ...business, businessDescription: e.target.value })
                }
                placeholder="What does your business do?"
              />

              <label className="settings-label">Address</label>
              <input
                className="settings-input"
                value={business.businessAddress}
                onChange={(e) =>
                  setBusiness({ ...business, businessAddress: e.target.value })
                }
                placeholder="Street, city, country"
              />

              <label className="settings-label">Website</label>
              <input
                className="settings-input"
                value={business.businessWebsite}
                onChange={(e) =>
                  setBusiness({ ...business, businessWebsite: e.target.value })
                }
                placeholder="https://example.com"
              />

              <label className="settings-label">Hours</label>
              <input
                className="settings-input"
                value={business.businessHours}
                onChange={(e) =>
                  setBusiness({ ...business, businessHours: e.target.value })
                }
                placeholder="Mon-Fri 9:00-18:00"
              />

              <button
                type="button"
                className="settings-btn"
                onClick={saveBusiness}
                disabled={businessBusy}
                style={{ marginTop: 12, width: "100%" }}
              >
                {businessBusy ? "Saving…" : "Save business profile"}
              </button>

              {businessNote && (
                <div className="settings-note">{businessNote}</div>
              )}

            </div>
          )}

          {businessNote && activePlan === "business" && (
            <div className="settings-note">{businessNote}</div>
          )}
        </section>

        {/* Plan & billing */}
        <section className="settings-card">
          <h3>Plan &amp; billing</h3>

          <div className="settings-row">
            <div>
              <div className="settings-row-title">Current plan</div>
              <div className="settings-row-desc">
                {PLAN_NAMES[activePlan as keyof typeof PLAN_NAMES] || "Free"}
                {planStatus?.planExpiresAt &&
                new Date(planStatus.planExpiresAt).getTime() > Date.now()
                  ? ` · Active until ${new Date(
                      planStatus.planExpiresAt
                    ).toLocaleDateString()}`
                  : " · Free features only"}
              </div>
            </div>
          </div>

          {planStatus && !planStatus.configured && (
            <div className="settings-note" style={{ marginTop: 8 }}>
              Billing is not configured yet. Add RAZORPAY_KEY_ID and
              RAZORPAY_KEY_SECRET on the server to enable payments.
            </div>
          )}

          {planStatus?.configured && (
            <div style={{ padding: "10px 0 14px" }}>
              <div
                style={{
                  display: "grid",
                  gap: 10,
                  gridTemplateColumns: "1fr 1fr",
                }}
              >
                <div
                  style={{
                    padding: 12,
                    border: "1px solid var(--border)",
                    borderRadius: 12,
                    background: "var(--surface-2)",
                  }}
                >
                  <div style={{ fontWeight: 800 }}>Pro</div>
                  <div style={{ fontSize: 12, color: "var(--text-muted)" }}>
                    ₹299 / month
                  </div>
                  <ul
                    style={{
                      margin: "8px 0 0",
                      paddingLeft: 18,
                      fontSize: 12,
                      color: "var(--text-muted)",
                      lineHeight: 1.6,
                    }}
                  >
                    <li>No ads</li>
                    <li>25 MB file uploads</li>
                    <li>HD photo quality</li>
                    <li>Custom wallpaper</li>
                    <li>Export chats</li>
                    <li>Pro badge</li>
                  </ul>
                  <button
                    type="button"
                    className="settings-btn"
                    onClick={() => upgradePlan("pro")}
                    disabled={billingBusy}
                    style={{ marginTop: 8, width: "100%" }}
                  >
                    {billingPlan === "pro"
                      ? "Please wait…"
                      : activePlan === "pro"
                      ? "Extend 30 days"
                      : "Upgrade to Pro"}
                  </button>
                </div>

                <div
                  style={{
                    padding: 12,
                    border: "1px solid var(--border)",
                    borderRadius: 12,
                    background: "var(--surface-2)",
                  }}
                >
                  <div style={{ fontWeight: 800 }}>Business</div>
                  <div style={{ fontSize: 12, color: "var(--text-muted)" }}>
                    ₹999 / month
                  </div>
                  <ul
                    style={{
                      margin: "8px 0 0",
                      paddingLeft: 18,
                      fontSize: 12,
                      color: "var(--text-muted)",
                      lineHeight: 1.6,
                    }}
                  >
                    <li>Everything in Pro</li>
                    <li>Business badge on chats</li>
                    <li>Business profile card</li>
                    <li>Name, category, address, website, hours</li>
                  </ul>
                  <button
                    type="button"
                    className="settings-btn"
                    onClick={() => upgradePlan("business")}
                    disabled={billingBusy}
                    style={{ marginTop: 8, width: "100%" }}
                  >
                    {billingPlan === "business"
                      ? "Please wait…"
                      : activePlan === "business"
                      ? "Extend 30 days"
                      : "Upgrade to Business"}
                  </button>
                </div>
              </div>
              <div className="settings-note" style={{ marginTop: 8 }}>
                Paid features stop when the plan ends. There is no auto-renewal.
              </div>
            </div>
          )}

          {billingNote && <div className="settings-note">{billingNote}</div>}

          <div
            className="settings-row-desc"
            style={{ marginTop: 12, fontSize: 12 }}
          >
            <Link to="/terms">Terms</Link> · <Link to="/privacy">Privacy</Link> ·{" "}
            <Link to="/refund">Refund policy</Link>
          </div>
        </section>

        {/* Privacy */}
        <section className="settings-card">
          <h3>Privacy</h3>

          <Toggle
            on={showLastSeen}
            onChange={toggleLastSeen}
            label="Show last seen"
            description={
              showLastSeen
                ? "Others can see when you were last active"
                : "Nobody can see your last seen time"
            }
          />

          {privacyNote && <div className="settings-note">{privacyNote}</div>}
        </section>

        {/* Chats */}
        <section className="settings-card">
          <h3>Chats</h3>

          <Toggle
            on={settings.enterToSend}
            onChange={(value) => updateSettings({ enterToSend: value })}
            label="Send with Enter"
            description="Off: use the Send button (Shift+Enter always adds a new line)"
          />

          <div className="settings-row">
            <div>
              <div className="settings-row-title">Chat wallpaper</div>
              <div className="settings-row-desc">Background of the message area</div>
            </div>

            <div style={{ display: "flex", gap: 8 }}>
              {WALLPAPERS.map((wall) => (
                <button
                  key={wall.id}
                  type="button"
                  title={wall.label}
                  aria-label={wall.label}
                  className="wallpaper-swatch"
                  data-active={settings.wallpaper === wall.id}
                  style={{ background: wall.color }}
                  onClick={() => updateSettings({ wallpaper: wall.id })}
                />
              ))}
            </div>
          </div>

          <div className="settings-row">
            <div>
              <div className="settings-row-title">Custom wallpaper</div>
              <div className="settings-row-desc">
                {paid
                  ? "Apni photo upload karo (device par save hoti hai)"
                  : "Pro feature — upgrade to Pro to use your own photo"}
              </div>
            </div>

            {!paid ? (
              <span className="business-badge">Pro</span>
            ) : (
            <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
              {settings.wallpaper === "custom" && settings.customWallpaper && (
                <img
                  src={settings.customWallpaper}
                  alt="Custom wallpaper"
                  className="wallpaper-thumb"
                />
              )}

              <label className="settings-btn" data-busy={wallpaperBusy}>
                {wallpaperBusy
                  ? "Please wait…"
                  : settings.customWallpaper
                  ? "Change"
                  : "Upload"}
                <input
                  type="file"
                  accept="image/*"
                  hidden
                  onChange={(e) => {
                    pickWallpaper(e.target.files?.[0]);
                    e.target.value = "";
                  }}
                />
              </label>

              {!!settings.customWallpaper && (
                <button
                  type="button"
                  className="settings-btn settings-btn-ghost"
                  onClick={removeWallpaper}
                >
                  Remove
                </button>
              )}
            </div>
            )}
          </div>

          {wallpaperNote && <div className="settings-note">{wallpaperNote}</div>}
        </section>

        {/* Notifications */}
        <section className="settings-card">
          <h3>Notifications</h3>

          <Toggle
            on={pushOn}
            onChange={(value) => void toggleBackgroundPush(value)}
            label="Background notifications"
            description="Banner and tone when the app is closed or in the background"
          />

          {pushNote && <div className="settings-note">{pushNote}</div>}

          <Toggle
            on={settings.messageTone}
            onChange={(value) => updateSettings({ messageTone: value })}
            label="Message tone"
            description="Short beep when a new message arrives"
          />

          <Toggle
            on={settings.notificationPopups}
            onChange={(value) => updateSettings({ notificationPopups: value })}
            label="In-app notifications"
            description="Popup card when a message arrives on another screen"
          />

          <Toggle
            on={settings.messagePreview}
            onChange={(value) => updateSettings({ messagePreview: value })}
            label="Message preview"
            description={
              settings.messagePreview
                ? "Notification shows the message text"
                : "Notification only shows the sender name"
            }
          />

        </section>

        {/* Security */}
        <section className="settings-card">
          <h3>Security</h3>

          <div style={{ padding: "10px 0 14px" }}>
            <label className="settings-label">Current password</label>
            <input
              type="password"
              className="settings-input"
              value={pwd.current}
              autoComplete="current-password"
              onChange={(e) => setPwd({ ...pwd, current: e.target.value })}
            />

            <label className="settings-label">New password</label>
            <input
              type="password"
              className="settings-input"
              value={pwd.next}
              autoComplete="new-password"
              onChange={(e) => setPwd({ ...pwd, next: e.target.value })}
            />

            <label className="settings-label">Confirm new password</label>
            <input
              type="password"
              className="settings-input"
              value={pwd.confirm}
              autoComplete="new-password"
              onChange={(e) => setPwd({ ...pwd, confirm: e.target.value })}
            />

            <button
              type="button"
              className="settings-btn"
              onClick={changePassword}
              disabled={pwdBusy}
              style={{ marginTop: 12, width: "100%" }}
            >
              {pwdBusy ? "Updating…" : "Change password"}
            </button>

            {pwdNote && <div className="settings-note">{pwdNote}</div>}
          </div>

          <div
            style={{
              borderTop: "1px solid var(--border)",
              marginTop: 14,
              padding: "16px 0 6px",
            }}
          >
            <div className="settings-row-title">Delete account</div>
            <div className="settings-row-desc">
              This removes your profile, chats, messages and photos for good.
              This cannot be undone.
            </div>

            <label className="settings-label">Enter your password to confirm</label>
            <input
              type="password"
              className="settings-input"
              value={deletePwd}
              autoComplete="current-password"
              onChange={(e) => setDeletePwd(e.target.value)}
            />

            <button
              type="button"
              className="settings-btn settings-btn-danger"
              onClick={deleteAccount}
              disabled={deleteBusy}
              style={{ marginTop: 12, width: "100%" }}
            >
              {deleteBusy ? "Deleting…" : "Delete my account"}
            </button>

            {deleteNote && <div className="settings-note">{deleteNote}</div>}
          </div>
        </section>

        {/* Storage */}
        <section className="settings-card">
          <h3>Storage &amp; data</h3>

          <div className="settings-row">
            <div>
              <div className="settings-row-title">Reset app settings</div>
              <div className="settings-row-desc">
                Restores default tones, wallpaper and notification options
              </div>
            </div>

            <button
              type="button"
              className="settings-btn settings-btn-ghost"
              onClick={clearLocalData}
            >
              Reset
            </button>
          </div>

          {dataNote && <div className="settings-note">{dataNote}</div>}
        </section>

        {/* About */}
        <section className="settings-card">
          <h3>About</h3>

          <div className="settings-row">
            <div>
              <div className="settings-row-title">NexaChat</div>
              <div className="settings-row-desc">Version 1.0.0 · Secure messaging &amp; calls</div>
            </div>
          </div>

          <div className="settings-row">
            <div>
              <div className="settings-row-title">Log out of this device</div>
              <div className="settings-row-desc">You can log back in anytime</div>
            </div>

            <button
              type="button"
              className="settings-btn settings-btn-danger"
              onClick={logout}
            >
              Log out
            </button>
          </div>
        </section>
      </div>
    </>
  );
}
