import { initializeApp } from "firebase/app";
import {
  browserLocalPersistence,
  createUserWithEmailAndPassword,
  getAuth,
  onAuthStateChanged,
  sendPasswordResetEmail,
  setPersistence,
  signInWithEmailAndPassword,
  signOut,
  updateProfile
} from "firebase/auth";
import {
  collection,
  doc,
  getDocs,
  getFirestore,
  onSnapshot,
  serverTimestamp,
  setDoc,
  writeBatch
} from "firebase/firestore";
import { firebaseConfig } from "./firebase-config.js";

const THEME_KEY = "daylight-theme-v1";
const APPEARANCE_KEY = "daylight-appearance-v1";
const WALLPAPER_DATABASE = "daylight-wallpaper-v1";
const WALLPAPER_STORE = "wallpapers";
const CLOCK_FORMAT_KEY = "daylight-clock-format-v1";
const wallpaperPresets = {
  lavender: "radial-gradient(ellipse at 70% 22%, #fff8ff 0 8%, transparent 40%), linear-gradient(135deg, #9e8dd2, #d6c9ed 55%, #f2d8e6)",
  sunset: "radial-gradient(circle at 62% 35%, #ffe6aa 0 13%, transparent 14%), linear-gradient(155deg, #684e8d, #dc8c8a 55%, #f5c99b)",
  ocean: "radial-gradient(ellipse at 20% 30%, #c8eff0 0 8%, transparent 44%), linear-gradient(145deg, #347d9b, #70b8bd 55%, #d2e8d5)",
  meadow: "radial-gradient(circle at 68% 28%, #fff2c3 0 10%, transparent 11%), linear-gradient(150deg, #4d876f, #a9c59a 55%, #e8dca8)"
};
const accentPalettes = {
  violet: { light: ["#7658d6", "#6142c3", "#f0ecfc"], dark: ["#a48aef", "#c0adff", "#302a43"] },
  ocean: { light: ["#3184cf", "#226db2", "#eaf3ff"], dark: ["#72b8f2", "#9acfff", "#263447"] },
  rose: { light: ["#d65d87", "#ba416c", "#fcecf3"], dark: ["#ed8caf", "#ffb5ce", "#432936"] },
  mint: { light: ["#32a687", "#21846c", "#e8f7f2"], dark: ["#69c9ad", "#91e2c8", "#263c37"] },
  amber: { light: ["#d29132", "#b4751c", "#fff4df"], dark: ["#e6b45e", "#f3ca7e", "#40372a"] }
};
const taskForm = document.querySelector("#task-form");
const taskInput = document.querySelector("#task-input");
const taskDescriptionInput = document.querySelector("#task-description");
const taskPriority = document.querySelector("#task-priority");
const taskDue = document.querySelector("#task-due");
const taskTime = document.querySelector("#task-time");
const taskRepeat = document.querySelector("#task-repeat");
const taskList = document.querySelector("#task-list");
const emptyState = document.querySelector("#empty-state");
const emptyTitle = document.querySelector("#empty-title");
const emptyCopy = document.querySelector("#empty-copy");
const toast = document.querySelector("#toast");
const toastMessage = document.querySelector("#toast-message");
const toastAction = document.querySelector("#toast-action");
const filterButtons = document.querySelectorAll("[data-filter]");
const clearCompletedButton = document.querySelector("#clear-completed");
const authBackdrop = document.querySelector("#auth-backdrop");
const authForm = document.querySelector("#auth-form");
const authName = document.querySelector("#auth-name");
const authEmail = document.querySelector("#auth-email");
const authPassword = document.querySelector("#auth-password");
const authConfirmPassword = document.querySelector("#auth-confirm-password");
const authError = document.querySelector("#auth-error");
const authSubmit = document.querySelector("#auth-submit");
const nameField = document.querySelector("#name-field");
const confirmPasswordField = document.querySelector("#confirm-password-field");
const profileMenu = document.querySelector("#profile-menu");
const accountBackdrop = document.querySelector("#account-backdrop");
const syncStatus = document.querySelector("#sync-status");

let activeFilter = "all";
let authMode = "signup";
let toastTimer;
let activeUser = null;
let tasks = [];
let selectedTaskIds = new Set();
let tasksLoading = false;
let calendarMonth = new Date(new Date().getFullYear(), new Date().getMonth(), 1);
let calendarSelectedDate = localDateKey(new Date());
let editingTaskId = null;
let editorSubtasks = [];
let confirmationResolver = null;
let undoBuffer = null;
let dragTaskId = null;
let stopTaskListener = null;
let firebaseApp = null;
let auth = null;
let db = null;
let authReady = false;
let clockUses24Hour = false;
let migrationAttempted = new Set();
let appearancePrefs = { accent: "violet", wallpaper: "none" };
let wallpaperObjectUrl = null;

function showToast(message, actionLabel = "", actionCallback = null) {
  if (!toast) return;
  toastMessage.textContent = message;
  toastAction.hidden = !actionLabel;
  toastAction.textContent = actionLabel;
  toastAction.onclick = actionCallback;
  toast.classList.add("is-visible");
  window.clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => {
    toast.classList.remove("is-visible");
    toastAction.hidden = true;
  }, actionLabel ? 8000 : 3800);
}

function loadAppearancePreferences() {
  try {
    const saved = JSON.parse(localStorage.getItem(APPEARANCE_KEY) || "{}");
    return {
      accent: Object.hasOwn(accentPalettes, saved.accent) ? saved.accent : "violet",
      wallpaper: saved.wallpaper === "custom" || saved.wallpaper === "none" || Object.hasOwn(wallpaperPresets, saved.wallpaper)
        ? saved.wallpaper
        : "none",
      hasCustomWallpaper: saved.hasCustomWallpaper === true
    };
  } catch (error) {
    console.warn("Could not load saved appearance preferences:", error);
    showToast("Couldn't load your saved appearance settings.");
    return { accent: "violet", wallpaper: "none", hasCustomWallpaper: false };
  }
}

function saveAppearancePreferences() {
  try {
    localStorage.setItem(APPEARANCE_KEY, JSON.stringify(appearancePrefs));
    return true;
  } catch (error) {
    console.error("Appearance preferences could not be saved:", error);
    showToast("Couldn't save appearance settings on this device.");
    return false;
  }
}

function applyAccent() {
  const palette = accentPalettes[appearancePrefs.accent] || accentPalettes.violet;
  const colors = palette[document.documentElement.dataset.theme === "dark" ? "dark" : "light"];
  document.documentElement.style.setProperty("--purple", colors[0]);
  document.documentElement.style.setProperty("--purple-dark", colors[1]);
  document.documentElement.style.setProperty("--purple-light", colors[2]);
}

function applyWallpaperBackground(background) {
  if (!background) {
    document.body.classList.remove("has-wallpaper");
    document.documentElement.style.removeProperty("--wallpaper-image");
    return;
  }
  document.documentElement.style.setProperty("--wallpaper-image", background);
  document.body.classList.add("has-wallpaper");
}

function applySelectedWallpaper() {
  if (appearancePrefs.wallpaper === "custom") {
    if (wallpaperObjectUrl) applyWallpaperBackground(`url("${wallpaperObjectUrl}")`);
    else applyWallpaperBackground("");
    return;
  }
  if (appearancePrefs.wallpaper === "none") {
    applyWallpaperBackground("");
    return;
  }
  applyWallpaperBackground(wallpaperPresets[appearancePrefs.wallpaper] || "");
}

function updateAppearanceControls() {
  const isDark = document.documentElement.dataset.theme === "dark";
  document.querySelectorAll(".mode-choice").forEach((button) => {
    const selected = button.dataset.mode === (isDark ? "dark" : "light");
    button.classList.toggle("is-selected", selected);
    button.setAttribute("aria-pressed", String(selected));
  });
  document.querySelectorAll(".accent-choice").forEach((button) => {
    button.setAttribute("aria-pressed", String(button.dataset.accent === appearancePrefs.accent));
  });
  document.querySelectorAll(".wallpaper-choice[data-wallpaper]").forEach((button) => {
    const selected = button.dataset.wallpaper === appearancePrefs.wallpaper;
    button.classList.toggle("is-selected", selected);
    button.setAttribute("aria-pressed", String(selected));
  });
  const customChoice = document.querySelector("#wallpaper-custom-choice");
  customChoice.hidden = !appearancePrefs.hasCustomWallpaper || !wallpaperObjectUrl;
  if (wallpaperObjectUrl) {
    customChoice.style.backgroundImage = `linear-gradient(#0002, #0002), url("${wallpaperObjectUrl}")`;
    customChoice.style.backgroundSize = "cover";
    customChoice.style.backgroundPosition = "center";
  }
  document.querySelector("#wallpaper-remove").disabled = appearancePrefs.wallpaper === "none";
  const status = document.querySelector("#wallpaper-status");
  if (appearancePrefs.wallpaper === "custom") {
    status.textContent = "Your photo wallpaper is active and saved in this browser.";
  } else if (appearancePrefs.wallpaper !== "none") {
    status.textContent = "Wallpaper selected. Your appearance is saved on this device.";
  } else {
    status.textContent = "Personal wallpapers stay on this device. Images up to 10 MB.";
  }
}

function openWallpaperDatabase() {
  return new Promise((resolve, reject) => {
    if (!window.indexedDB) {
      reject(new Error("This browser does not support local wallpaper storage."));
      return;
    }
    const request = window.indexedDB.open(WALLPAPER_DATABASE, 1);
    request.onupgradeneeded = () => {
      if (!request.result.objectStoreNames.contains(WALLPAPER_STORE)) {
        request.result.createObjectStore(WALLPAPER_STORE);
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error || new Error("Could not open wallpaper storage."));
  });
}

async function storeWallpaperImage(file) {
  const database = await openWallpaperDatabase();
  await new Promise((resolve, reject) => {
    const transaction = database.transaction(WALLPAPER_STORE, "readwrite");
    transaction.objectStore(WALLPAPER_STORE).put(file, "custom");
    transaction.oncomplete = resolve;
    transaction.onerror = () => reject(transaction.error || new Error("Could not save the wallpaper image."));
    transaction.onabort = () => reject(transaction.error || new Error("Wallpaper storage was interrupted."));
  }).finally(() => database.close());
}

async function getWallpaperImage() {
  const database = await openWallpaperDatabase();
  return new Promise((resolve, reject) => {
    const transaction = database.transaction(WALLPAPER_STORE, "readonly");
    const request = transaction.objectStore(WALLPAPER_STORE).get("custom");
    request.onsuccess = () => resolve(request.result || null);
    request.onerror = () => reject(request.error || new Error("Could not read the saved wallpaper."));
    transaction.oncomplete = () => database.close();
    transaction.onerror = () => {
      database.close();
      reject(transaction.error || new Error("Could not read the saved wallpaper."));
    };
  });
}

async function removeWallpaperImage() {
  const database = await openWallpaperDatabase();
  await new Promise((resolve, reject) => {
    const transaction = database.transaction(WALLPAPER_STORE, "readwrite");
    transaction.objectStore(WALLPAPER_STORE).delete("custom");
    transaction.oncomplete = resolve;
    transaction.onerror = () => reject(transaction.error || new Error("Could not remove the saved wallpaper."));
    transaction.onabort = () => reject(transaction.error || new Error("Wallpaper removal was interrupted."));
  }).finally(() => database.close());
}

async function restoreSavedWallpaper() {
  if (!appearancePrefs.hasCustomWallpaper) {
    applySelectedWallpaper();
    updateAppearanceControls();
    return;
  }
  try {
    const file = await getWallpaperImage();
    if (!file) {
      appearancePrefs.hasCustomWallpaper = false;
      if (appearancePrefs.wallpaper === "custom") appearancePrefs.wallpaper = "none";
      saveAppearancePreferences();
    } else {
      wallpaperObjectUrl = URL.createObjectURL(file);
    }
  } catch (error) {
    console.error("Saved wallpaper could not be loaded:", error);
    appearancePrefs.hasCustomWallpaper = false;
    if (appearancePrefs.wallpaper === "custom") appearancePrefs.wallpaper = "none";
    saveAppearancePreferences();
    showToast("Couldn't load your saved wallpaper. Choose the image again.");
  }
  applySelectedWallpaper();
  updateAppearanceControls();
}

function setSyncStatus(message, state) {
  syncStatus.textContent = message;
  syncStatus.dataset.state = state;
  syncStatus.setAttribute("aria-label", `Cloud sync: ${message}`);
}

function hasFirebaseConfig() {
  return ["apiKey", "authDomain", "projectId", "appId"].every((key) => {
    const value = firebaseConfig[key];
    return typeof value === "string" && value.length > 0 && !value.startsWith("YOUR_");
  });
}

function configureFirebase() {
  if (!hasFirebaseConfig()) {
    document.querySelector("#auth-note").textContent =
      "Setup needed: add your Firebase web app config in firebase-config.js.";
    setSyncStatus("Setup required", "error");
    return false;
  }
  try {
    firebaseApp = initializeApp(firebaseConfig);
    auth = getAuth(firebaseApp);
    db = getFirestore(firebaseApp);
    return true;
  } catch (error) {
    document.querySelector("#auth-note").textContent =
      "Firebase could not start. Check the web app settings in firebase-config.js.";
    setSyncStatus("Connection error", "error");
    console.error("Firebase initialization failed:", error);
    return false;
  }
}

function firebaseErrorMessage(error, action) {
  const code = error && error.code;
  if (code === "auth/invalid-email") return "Enter a valid email address.";
  if (code === "auth/email-already-in-use") return "This email already has an account. Log in instead.";
  if (code === "auth/invalid-credential" || code === "auth/user-not-found" || code === "auth/wrong-password") {
    return "Email or password is incorrect.";
  }
  if (code === "auth/too-many-requests") return "Too many attempts. Wait a little, then try again.";
  if (code === "auth/network-request-failed") return "Network error. Check your connection and try again.";
  if (code === "auth/configuration-not-found") {
    return "Firebase Authentication isn't set up for this project. In Firebase Console, open Authentication → Get started, then enable Email/Password.";
  }
  if (code === "auth/unauthorized-domain") {
    return "This website isn't authorized for Firebase Authentication. Add its domain under Authentication → Settings → Authorized domains.";
  }
  if (code === "auth/unauthorized-continue-uri") return "Add this website domain to Firebase Authentication's Authorized domains.";
  if (code === "auth/invalid-continue-uri") return "The reset-link return URL is invalid. Check the Firebase Authorized domains and app URL.";
  if (code === "auth/operation-not-allowed") return "Enable Email/Password in Firebase Authentication sign-in providers.";
  if (code === "auth/weak-password") return "Choose a stronger password with at least 8 characters.";
  if (code === "permission-denied" || code === "firestore/permission-denied") {
    return "Cloud access was denied. Publish the provided Firestore security rules.";
  }
  if (action === "reset") {
    return "Couldn't send the reset email. Check the address, Firebase setup, and connection.";
  }
  return "Something went wrong. Check Firebase setup and your internet connection, then try again.";
}

function showAuth(mode) {
  authMode = mode;
  const isSignup = mode === "signup";
  const isReset = mode === "reset";
  const isLogin = mode === "login";
  authBackdrop.hidden = false;
  document.querySelector("#auth-title").textContent = isSignup
    ? "Create your account"
    : isReset
      ? "Reset your password"
      : "Welcome back";
  document.querySelector("#auth-description").textContent = isSignup
    ? "Create an account to sync your tasks securely across devices."
    : isReset
      ? "We'll email you a secure link to choose a new password."
      : "Log in with your email and password to continue.";
  authSubmit.textContent = isSignup ? "Create account" : isReset ? "Email reset link" : "Log in";
  document.querySelector(".auth-tabs").hidden = isReset;
  document.querySelector("#signup-tab").classList.toggle("is-active", isSignup);
  document.querySelector("#signup-tab").setAttribute("aria-selected", String(isSignup));
  document.querySelector("#login-tab").classList.toggle("is-active", isLogin);
  document.querySelector("#login-tab").setAttribute("aria-selected", String(isLogin));
  nameField.hidden = !isSignup;
  authName.required = isSignup;
  authPassword.closest(".auth-field").hidden = isReset;
  authPassword.required = !isReset;
  authPassword.autocomplete = isSignup ? "new-password" : "current-password";
  confirmPasswordField.hidden = !isSignup;
  authConfirmPassword.required = isSignup;
  document.querySelector("#forgot-password").hidden = !isLogin;
  document.querySelector("#auth-back-to-login").hidden = !isReset;
  authError.textContent = "";
  authSubmit.disabled = !authReady;
  window.setTimeout(() => (isSignup ? authName : authEmail).focus(), 0);
}

function updateProfileDisplayUI() {
  if (!activeUser) return;
  const displayName = activeUser.displayName || activeUser.email?.split("@")[0] || "My workspace";
  document.querySelector("#profile-name").textContent = displayName;
  document.querySelector("#profile-email").textContent = activeUser.email || "";
  document.querySelector("#profile-avatar").textContent = displayName.trim().charAt(0).toUpperCase() || "Y";
}

function showResetEmailConfirmation() {
  authError.textContent = "";
  document.querySelector("#auth-description").textContent =
    "If an account exists for this address, Firebase has sent a password reset link. Check your inbox and spam folder.";
  authSubmit.textContent = "Email sent";
  authSubmit.disabled = true;
  document.querySelector("#auth-back-to-login").hidden = false;
  showToast("If an account exists, check your email for a password reset link.");
}

function getTaskCollection(userId) {
  return collection(db, "users", userId, "tasks");
}

function localDateKey(date) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function subtasksFrom(value) {
  if (!Array.isArray(value)) return [];
  return value.slice(0, 50).filter((entry) =>
    entry &&
    typeof entry.id === "string" &&
    typeof entry.text === "string" &&
    typeof entry.completed === "boolean"
  ).map((entry) => ({
    id: entry.id,
    text: entry.text.slice(0, 120),
    completed: entry.completed
  }));
}

function normalizeTask(id, value) {
  if (!value || typeof value.text !== "string" || typeof value.completed !== "boolean") return null;
  const createdAt = typeof value.createdAt === "number" ? value.createdAt : Date.now();
  return {
    id,
    text: value.text,
    description: typeof value.description === "string" ? value.description : "",
    completed: value.completed,
    archived: value.archived === true,
    priority: ["low", "normal", "high"].includes(value.priority) ? value.priority : "normal",
    dueDate: typeof value.dueDate === "string" ? value.dueDate : "",
    dueTime: typeof value.dueTime === "string" ? value.dueTime : "",
    repeat: ["none", "daily", "weekly", "monthly"].includes(value.repeat) ? value.repeat : "none",
    subtasks: subtasksFrom(value.subtasks),
    myDay: value.myDay === true,
    order: Number.isInteger(value.order) ? value.order : createdAt,
    completedAt: typeof value.completedAt === "number" ? value.completedAt : 0,
    seriesId: typeof value.seriesId === "string" ? value.seriesId : id,
    createdAt
  };
}

function legacyTasksForEmail(email) {
  try {
    const previousAccounts = JSON.parse(localStorage.getItem("daylight-accounts-v1") || "[]");
    const previousAccount = Array.isArray(previousAccounts)
      ? previousAccounts.find((account) => account.email?.toLowerCase() === email.toLowerCase())
      : null;
    if (previousAccount) {
      const key = `daylight-user-tasks-v1-${encodeURIComponent(previousAccount.id)}`;
      const saved = JSON.parse(localStorage.getItem(key) || "[]");
      if (Array.isArray(saved)) return saved;
    }

    const originalTasks = JSON.parse(localStorage.getItem("daylight-tasks-v1") || "[]");
    return Array.isArray(originalTasks) ? originalTasks : [];
  } catch (error) {
    console.warn("Could not inspect previous local tasks for import:", error);
    return [];
  }
}

async function importLegacyTasks(user) {
  const migrationKey = `daylight-firestore-import-v1-${user.uid}`;
  if (migrationAttempted.has(user.uid)) return;
  migrationAttempted.add(user.uid);

  try {
    if (localStorage.getItem(migrationKey) === "true") return;
    const collectionRef = getTaskCollection(user.uid);
    const existing = await getDocs(collectionRef);
    if (!existing.empty) {
      localStorage.setItem(migrationKey, "true");
      return;
    }

    const legacy = legacyTasksForEmail(user.email || "");
    const validTasks = legacy.filter((task) =>
      task &&
      typeof task.id === "string" &&
      typeof task.text === "string" &&
      typeof task.completed === "boolean" &&
      typeof task.createdAt === "number"
    );
    if (validTasks.length) {
      for (let offset = 0; offset < validTasks.length; offset += 450) {
        const batch = writeBatch(db);
        validTasks.slice(offset, offset + 450).forEach((task) => {
          batch.set(doc(collectionRef, task.id), {
            text: task.text.slice(0, 160),
            description: typeof task.description === "string" ? task.description.slice(0, 2000) : "",
            completed: task.completed,
            archived: task.archived === true,
            priority: ["low", "normal", "high"].includes(task.priority) ? task.priority : "normal",
            dueDate: typeof task.dueDate === "string" ? task.dueDate : "",
            dueTime: typeof task.dueTime === "string" ? task.dueTime : "",
            repeat: "none",
            subtasks: [],
            myDay: false,
            order: Number.isInteger(task.order) ? task.order : task.createdAt,
            completedAt: task.completed ? task.createdAt : 0,
            seriesId: task.id,
            createdAt: task.createdAt,
            updatedAt: serverTimestamp()
          });
        });
        await batch.commit();
      }
      showToast(`${validTasks.length} previous ${validTasks.length === 1 ? "task" : "tasks"} imported.`);
    }
    localStorage.setItem(migrationKey, "true");
  } catch (error) {
    console.error("Task import failed:", error);
    showToast("Couldn't import old tasks. Check Firestore rules and try again.");
  }
}

function startTaskSync(user) {
  if (stopTaskListener) stopTaskListener();
  tasks = [];
  tasksLoading = true;
  render();
  setSyncStatus("Connecting", "pending");
  migrationAttempted.delete(user.uid);
  stopTaskListener = onSnapshot(
    getTaskCollection(user.uid),
    (snapshot) => {
      tasks = snapshot.docs
        .map((taskDoc) => normalizeTask(taskDoc.id, taskDoc.data()))
        .filter(Boolean);
      const taskIds = new Set(tasks.map((task) => task.id));
      selectedTaskIds.forEach((id) => {
        if (!taskIds.has(id)) selectedTaskIds.delete(id);
      });
      tasksLoading = false;
      render();
      setSyncStatus(navigator.onLine ? "Synced" : "Offline", navigator.onLine ? "ready" : "offline");
      void importLegacyTasks(user);
    },
    (error) => {
      tasksLoading = false;
      render();
      console.error("Task sync failed:", error);
      setSyncStatus("Sync error", "error");
      showToast(firebaseErrorMessage(error, "sync"));
    }
  );
}

function stopTaskSync() {
  if (stopTaskListener) stopTaskListener();
  stopTaskListener = null;
  tasks = [];
  tasksLoading = false;
  selectedTaskIds.clear();
  if (undoBuffer?.timer) window.clearTimeout(undoBuffer.timer);
  undoBuffer = null;
  render();
}

function taskPayload(task) {
  return {
    text: task.text,
    description: task.description || "",
    completed: task.completed,
    archived: task.archived,
    priority: task.priority,
    dueDate: task.dueDate,
    dueTime: task.dueTime || "",
    repeat: task.repeat || "none",
    subtasks: subtasksFrom(task.subtasks),
    myDay: task.myDay === true,
    order: Number.isInteger(task.order) ? task.order : task.createdAt,
    completedAt: task.completedAt || 0,
    seriesId: task.seriesId || task.id,
    createdAt: task.createdAt,
    updatedAt: serverTimestamp()
  };
}

async function saveTask(task) {
  if (!activeUser || !db) throw new Error("You need to log in before saving tasks.");
  await setDoc(doc(db, "users", activeUser.uid, "tasks", task.id), taskPayload(task));
}

function applyTheme(theme) {
  const isDark = theme === "dark";
  document.documentElement.dataset.theme = isDark ? "dark" : "light";
  const toggle = document.querySelector("#theme-toggle");
  toggle.setAttribute("aria-pressed", String(isDark));
  document.querySelector("#theme-label").textContent = isDark ? "Light theme" : "Dark theme";
  document.querySelector("#theme-icon").textContent = isDark ? "☀" : "☾";
  document.querySelector('meta[name="theme-color"]').content = isDark ? "#191820" : "#f7f7fa";
  applyAccent();
  updateAppearanceControls();
}

function formatTaskDate(timestamp) {
  return new Intl.DateTimeFormat(undefined, {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit"
  }).format(new Date(timestamp));
}

function formatDueDate(value, time = "") {
  if (!value) return "";
  const [year, month, day] = value.split("-").map(Number);
  const dateText = new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric" })
    .format(new Date(year, month - 1, day));
  if (!time) return dateText;
  const [hours, minutes] = time.split(":").map(Number);
  const timeText = new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" })
    .format(new Date(year, month - 1, day, hours, minutes));
  return `${dateText} · ${timeText}`;
}

function taskIsOverdue(task) {
  if (!task.dueDate || task.completed || task.archived) return false;
  const today = localDateKey(new Date());
  if (task.dueDate < today) return true;
  return task.dueDate === today && Boolean(task.dueTime) &&
    new Date(`${task.dueDate}T${task.dueTime}`).getTime() < Date.now();
}

function getVisibleTasks() {
  const nonArchived = tasks.filter((task) => !task.archived);
  const today = localDateKey(new Date());
  const byOrder = (left, right) => left.order - right.order || left.createdAt - right.createdAt;
  if (activeFilter === "today") return nonArchived.filter((task) => !task.completed && task.dueDate === today).sort(byOrder);
  if (activeFilter === "upcoming") return nonArchived.filter((task) => !task.completed && task.dueDate > today).sort(byOrder);
  if (activeFilter === "overdue") return nonArchived.filter((task) => taskIsOverdue(task)).sort(byOrder);
  if (activeFilter === "myday") return nonArchived.filter((task) => !task.completed && task.myDay).sort(byOrder);
  if (activeFilter === "calendar") return nonArchived.filter((task) => task.dueDate === calendarSelectedDate).sort(byOrder);
  if (activeFilter === "active") return nonArchived.filter((task) => !task.completed).sort(byOrder);
  if (activeFilter === "completed") return nonArchived.filter((task) => task.completed).sort(byOrder);
  if (activeFilter === "archived") return tasks.filter((task) => task.archived).sort(byOrder);
  return nonArchived.sort(byOrder);
}

function makeIcon(path) {
  const icon = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  icon.setAttribute("viewBox", "0 0 24 24");
  icon.setAttribute("fill", "none");
  const iconPath = document.createElementNS("http://www.w3.org/2000/svg", "path");
  iconPath.setAttribute("d", path);
  icon.append(iconPath);
  return icon;
}

function makeAction(label, iconPath, className, action) {
  const button = document.createElement("button");
  button.type = "button";
  button.className = `task-action ${className}`;
  button.setAttribute("aria-label", label);
  button.dataset.action = action;
  button.append(makeIcon(iconPath));
  return button;
}

function createTaskElement(task) {
  const item = document.createElement("li");
  const isOverdue = taskIsOverdue(task);
  item.className = `task-item${task.completed ? " is-completed" : ""}${task.archived ? " is-archived" : ""}${isOverdue ? " is-overdue" : ""}`;
  item.dataset.id = task.id;
  item.draggable = activeFilter === "all" && !task.archived;

  if (!task.archived) {
    const select = document.createElement("input");
    select.type = "checkbox";
    select.className = "task-select";
    select.checked = selectedTaskIds.has(task.id);
    select.dataset.action = "select";
    select.setAttribute("aria-label", `Select ${task.text}`);
    item.append(select);
  }

  if (!task.archived) {
    const checkbox = document.createElement("button");
    checkbox.type = "button";
    checkbox.className = "task-check";
    checkbox.dataset.action = "toggle";
    checkbox.setAttribute("aria-label", task.completed ? `Mark ${task.text} as active` : `Complete ${task.text}`);
    checkbox.setAttribute("aria-pressed", String(task.completed));
    if (task.completed) checkbox.append(makeIcon("m5 12 4 4L19 6"));
    item.append(checkbox);
  }

  const main = document.createElement("div");
  main.className = "task-main";
  const text = document.createElement("div");
  text.className = "task-text";
  text.textContent = task.text;
  if (task.description) {
    const description = document.createElement("p");
    description.className = "task-description";
    description.textContent = task.description;
    main.append(text, description);
  } else {
    main.append(text);
  }
  const details = document.createElement("div");
  details.className = "task-details";
  const meta = document.createElement("span");
  meta.className = "task-meta";
  meta.textContent = `Added ${formatTaskDate(task.createdAt)}`;
  details.append(meta);

  const priority = document.createElement("span");
  priority.className = `task-priority priority-${task.priority === "normal" ? "medium" : task.priority}`;
  const priorityDot = document.createElement("span");
  priorityDot.className = "priority-dot";
  const priorityName = task.priority === "normal" ? "Medium" : `${task.priority.charAt(0).toUpperCase()}${task.priority.slice(1)}`;
  priority.append(priorityDot, document.createTextNode(`${priorityName} priority`));
  details.append(priority);
  if (task.dueDate) {
    const due = document.createElement("span");
    due.className = "task-due-label";
    due.textContent = `${isOverdue ? "Overdue · " : "Due "}${formatDueDate(task.dueDate, task.dueTime)}`;
    details.append(due);
  }
  if (task.repeat !== "none") {
    const repeat = document.createElement("span");
    repeat.className = "task-repeat-label";
    repeat.textContent = `↻ ${task.repeat}`;
    details.append(repeat);
  }
  if (task.subtasks.length) {
    const subtaskProgress = document.createElement("span");
    subtaskProgress.className = "task-subtask-count";
    subtaskProgress.textContent = `${task.subtasks.filter((entry) => entry.completed).length}/${task.subtasks.length} subtasks`;
    details.append(subtaskProgress);
  }
  main.append(details);
  if (task.subtasks.length && !task.archived) {
    const subtaskList = document.createElement("ul");
    subtaskList.className = "task-subtask-list";
    task.subtasks.forEach((subtask) => {
      const subtaskItem = document.createElement("li");
      const subtaskCheckbox = document.createElement("input");
      subtaskCheckbox.type = "checkbox";
      subtaskCheckbox.checked = subtask.completed;
      subtaskCheckbox.dataset.action = "subtask-toggle";
      subtaskCheckbox.dataset.subtaskId = subtask.id;
      subtaskCheckbox.setAttribute("aria-label", `${subtask.completed ? "Reopen" : "Complete"} subtask ${subtask.text}`);
      const subtaskText = document.createElement("span");
      subtaskText.textContent = subtask.text;
      subtaskText.className = subtask.completed ? "is-subtask-completed" : "";
      subtaskItem.append(subtaskCheckbox, subtaskText);
      subtaskList.append(subtaskItem);
    });
    main.append(subtaskList);
  }

  const actions = document.createElement("div");
  actions.className = "task-actions";
  if (task.archived) {
    actions.append(makeAction("Restore task", "M4 12a8 8 0 1 0 2.3-5.7L4 9m0-5v5h5", "restore", "restore"));
  } else {
    actions.append(
      makeAction(`Edit ${task.text}`, "M12 20h9M16.5 3.5a2.1 2.1 0 0 1 3 3L8 18l-4 1 1-4Z", "edit", "edit"),
      makeAction(task.myDay ? "Remove from My Day" : "Plan for My Day", "M12 3v2m0 14v2M3 12h2m14 0h2M5.64 5.64l1.42 1.42m9.88 9.88 1.42 1.42m0-12.72-1.42 1.42m-9.88 9.88-1.42 1.42", "plan-day", "plan-day"),
      makeAction("Archive task", "M4 7h16v13H4zM3 4h18v3H3zM9 11h6", "archive", "archive")
    );
  }
  actions.append(makeAction(`Delete ${task.text}`, "M3 6h18M8 6V4h8v2m3 0-1 14H6L5 6m5 4v6m4-6v6", "delete", "delete"));
  item.append(main, actions);
  return item;
}

function updateProgress() {
  const nonArchived = tasks.filter((task) => !task.archived);
  const today = localDateKey(new Date());
  const dailyTasks = nonArchived.filter((task) => task.dueDate === today || task.myDay);
  const completedToday = dailyTasks.filter((task) => task.completed).length;
  const totalToday = dailyTasks.length;
  const percentage = totalToday ? Math.round((completedToday / totalToday) * 100) : 0;
  const completedTasks = nonArchived.filter((task) => task.completed).length;
  document.querySelector("#all-count").textContent = String(nonArchived.length);
  document.querySelector("#active-count").textContent = String(nonArchived.length - completedTasks);
  document.querySelector("#completed-count").textContent = String(completedTasks);
  document.querySelector("#archived-count").textContent = String(tasks.filter((task) => task.archived).length);
  const weekStart = new Date();
  weekStart.setHours(0, 0, 0, 0);
  weekStart.setDate(weekStart.getDate() - ((weekStart.getDay() + 6) % 7));
  const monthStart = new Date(new Date().getFullYear(), new Date().getMonth(), 1);
  const completedThisWeek = tasks.filter((task) => task.completed && (task.completedAt || task.createdAt) >= weekStart.getTime()).length;
  const completedThisMonth = tasks.filter((task) => task.completed && (task.completedAt || task.createdAt) >= monthStart.getTime()).length;
  document.querySelector("#today-count").textContent = String(nonArchived.filter((task) => !task.completed && task.dueDate === today).length);
  document.querySelector("#upcoming-count").textContent = String(nonArchived.filter((task) => !task.completed && task.dueDate > today).length);
  document.querySelector("#overdue-count").textContent = String(nonArchived.filter(taskIsOverdue).length);
  document.querySelector("#myday-count").textContent = String(nonArchived.filter((task) => !task.completed && task.myDay).length);
  document.querySelector("#stat-due-today").textContent = String(nonArchived.filter((task) => !task.completed && task.dueDate === today).length);
  document.querySelector("#stat-week-done").textContent = String(completedThisWeek);
  document.querySelector("#stat-month-done").textContent = String(completedThisMonth);
  const progressNumber = document.querySelector("#progress-number");
  progressNumber.replaceChildren(document.createTextNode(String(completedToday)));
  const denominator = document.createElement("span");
  denominator.textContent = `/${totalToday}`;
  progressNumber.append(denominator);
  document.querySelector("#progress-track").setAttribute("aria-valuenow", String(percentage));
  document.querySelector("#progress-fill").style.width = `${percentage}%`;
  document.querySelector("#progress-message").textContent = totalToday === 0
    ? "A fresh start is a good start."
    : completedToday === totalToday
      ? "Look at you go. Everything is done!"
      : completedToday > 0
        ? "Nice progress. Keep that momentum going."
        : "One small step at a time.";
}

function startOfLocalDay(date) {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate());
}

function renderDashboard() {
  const dashboard = document.querySelector("#dashboard-grid");
  dashboard.hidden = !["all", "today", "myday"].includes(activeFilter);

  const chart = document.querySelector("#week-chart");
  const today = startOfLocalDay(new Date());
  const days = Array.from({ length: 7 }, (_, index) => {
    const date = new Date(today);
    date.setDate(today.getDate() - (6 - index));
    const nextDay = new Date(date);
    nextDay.setDate(date.getDate() + 1);
    const key = localDateKey(date);
    const planned = tasks.filter((task) => {
      if (task.archived) return false;
      if (task.dueDate) return task.dueDate === key;
      return localDateKey(new Date(task.createdAt)) === key;
    }).length;
    const completed = tasks.filter((task) => {
      if (!task.completed || task.archived) return false;
      const completedAt = task.completedAt || task.createdAt;
      return completedAt >= date.getTime() && completedAt < nextDay.getTime();
    }).length;
    return { date, planned, completed };
  });
  const maxCount = Math.max(1, ...days.flatMap(({ planned, completed }) => [planned, completed]));
  chart.replaceChildren(...days.map(({ date, planned, completed }) => {
    const day = document.createElement("div");
    day.className = "week-day";
    if (localDateKey(date) === localDateKey(today)) day.classList.add("is-today");
    day.setAttribute("aria-label", `${new Intl.DateTimeFormat(undefined, { weekday: "long", month: "long", day: "numeric" }).format(date)}: ${planned} planned, ${completed} completed`);

    const values = document.createElement("div");
    values.className = "week-day-bars";
    const plannedBar = document.createElement("span");
    plannedBar.className = "week-bar week-bar-planned";
    plannedBar.style.height = `${Math.max(4, planned / maxCount * 58)}px`;
    const completedBar = document.createElement("span");
    completedBar.className = "week-bar week-bar-completed";
    completedBar.style.height = `${Math.max(4, completed / maxCount * 58)}px`;
    values.append(plannedBar, completedBar);

    const label = document.createElement("span");
    label.className = "week-day-label";
    label.textContent = new Intl.DateTimeFormat(undefined, { weekday: "short" }).format(date);
    day.append(values, label);
    return day;
  }));
  chart.setAttribute("aria-label", days.map(({ date, planned, completed }) =>
    `${new Intl.DateTimeFormat(undefined, { weekday: "long" }).format(date)}: ${planned} planned and ${completed} completed`
  ).join(". "));
  const completedThisWeek = days.reduce((sum, day) => sum + day.completed, 0);
  document.querySelector("#week-summary").textContent = completedThisWeek
    ? `${completedThisWeek} ${completedThisWeek === 1 ? "task" : "tasks"} completed this week`
    : "Your progress will show here";

  const upcoming = tasks
    .filter((task) => !task.archived && !task.completed && task.dueDate >= localDateKey(today))
    .sort((left, right) => left.dueDate.localeCompare(right.dueDate) || left.dueTime.localeCompare(right.dueTime))
    .slice(0, 3);
  const upcomingList = document.querySelector("#upcoming-preview-list");
  document.querySelector("#upcoming-preview-count").textContent =
    `${upcoming.length} ${upcoming.length === 1 ? "task" : "tasks"}`;
  if (!upcoming.length) {
    const empty = document.createElement("p");
    empty.className = "upcoming-empty";
    empty.textContent = tasksLoading ? "Loading your next tasks…" : "No scheduled tasks coming up. Your calendar is clear.";
    upcomingList.replaceChildren(empty);
    return;
  }
  upcomingList.replaceChildren(...upcoming.map((task) => {
    const item = document.createElement("button");
    item.type = "button";
    item.className = "upcoming-preview-item";
    item.dataset.taskId = task.id;
    item.setAttribute("aria-label", `Edit ${task.text}`);

    const marker = document.createElement("span");
    marker.className = `upcoming-marker priority-${task.priority}`;
    marker.setAttribute("aria-hidden", "true");
    const details = document.createElement("span");
    details.className = "upcoming-preview-details";
    const title = document.createElement("strong");
    title.textContent = task.text;
    const due = document.createElement("span");
    const dueDate = new Date(`${task.dueDate}T12:00:00`);
    const dateLabel = task.dueDate === localDateKey(today)
      ? "Today"
      : new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric" }).format(dueDate);
    due.textContent = `${dateLabel}${task.dueTime ? ` · ${task.dueTime}` : ""}`;
    details.append(title, due);
    const arrow = document.createElement("span");
    arrow.className = "upcoming-arrow";
    arrow.setAttribute("aria-hidden", "true");
    arrow.textContent = "›";
    item.append(marker, details, arrow);
    return item;
  }));
}

function updateLiveClock() {
  const now = new Date();
  const hourHand = document.querySelector("#clock-hour-hand");
  const minuteHand = document.querySelector("#clock-minute-hand");
  const secondHand = document.querySelector("#clock-second-hand");
  if (!hourHand || !minuteHand || !secondHand) return;
  const hours = now.getHours();
  const minutes = now.getMinutes();
  const seconds = now.getSeconds();
  hourHand.setAttribute("transform", `rotate(${(hours % 12) * 30 + minutes * 0.5} 60 60)`);
  minuteHand.setAttribute("transform", `rotate(${minutes * 6 + seconds * 0.1} 60 60)`);
  secondHand.setAttribute("transform", `rotate(${seconds * 6} 60 60)`);
  document.querySelector("#clock-time").textContent = new Intl.DateTimeFormat(undefined, {
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: !clockUses24Hour
  }).format(now);
  document.querySelector("#clock-date").textContent = new Intl.DateTimeFormat(undefined, {
    weekday: "long",
    month: "long",
    day: "numeric"
  }).format(now);
  const timeZoneName = new Intl.DateTimeFormat(undefined, { timeZoneName: "short" })
    .formatToParts(now)
    .find((part) => part.type === "timeZoneName")?.value;
  document.querySelector("#clock-zone").textContent =
    `${Intl.DateTimeFormat().resolvedOptions().timeZone}${timeZoneName ? ` · ${timeZoneName}` : ""}`;
  const formatToggle = document.querySelector("#clock-format-toggle");
  formatToggle.textContent = clockUses24Hour ? "12H" : "24H";
  formatToggle.setAttribute("aria-pressed", String(clockUses24Hour));
  formatToggle.setAttribute("aria-label", `Switch to ${clockUses24Hour ? "12-hour" : "24-hour"} time`);
}

function updateViewLabels() {
  const labels = {
    today: ["Today's tasks", "Tasks with a deadline today"],
    upcoming: ["Coming up", "Your future deadlines"],
    overdue: ["Overdue tasks", "Tasks that need a little attention"],
    myday: ["My Day", "The tasks you chose to focus on today"],
    calendar: ["Calendar", "Browse tasks by date"],
    all: ["All tasks", "Everything on your list, in your order"],
    active: ["In progress", "Tasks still waiting for you"],
    completed: ["Completed", "A look at what you've finished"],
    archived: ["Archived", "Tasks you've tucked away"]
  };
  const [title, subtitle] = labels[activeFilter] || labels.all;
  document.querySelector("#task-heading").firstChild.textContent = title;
  document.querySelector("#section-subtitle").textContent = subtitle;
  document.querySelector("#current-filter-label").textContent = title;
}

function updateEmptyState(visibleTasks) {
  emptyState.hidden = visibleTasks.length > 0 || tasksLoading;
  if (!emptyState.hidden) {
    if (activeFilter === "today") {
      emptyTitle.textContent = "Your day is clear";
      emptyCopy.textContent = "Tasks due today will show up here.";
    } else if (activeFilter === "upcoming") {
      emptyTitle.textContent = "Nothing coming up";
      emptyCopy.textContent = "Add a due date to see future tasks here.";
    } else if (activeFilter === "overdue") {
      emptyTitle.textContent = "No overdue tasks";
      emptyCopy.textContent = "You're all caught up on deadlines.";
    } else if (activeFilter === "myday") {
      emptyTitle.textContent = "Plan your day";
      emptyCopy.textContent = "Use the sun icon on a task to add it to My Day.";
    } else if (activeFilter === "calendar") {
      emptyTitle.textContent = "No tasks on this date";
      emptyCopy.textContent = "Choose another day or add a task with a due date.";
    } else if (activeFilter === "completed") {
      emptyTitle.textContent = "Nothing completed just yet";
      emptyCopy.textContent = "Finish a task and it will show up here.";
    } else if (activeFilter === "active" && tasks.some((task) => !task.completed && !task.archived)) {
      emptyTitle.textContent = "All caught up";
      emptyCopy.textContent = "You've finished every task. Enjoy the breathing room.";
    } else if (activeFilter === "archived") {
      emptyTitle.textContent = "Nothing archived";
      emptyCopy.textContent = "Archive a task to tuck it away for later.";
    } else {
      emptyTitle.textContent = "Your day is a blank canvas";
      emptyCopy.textContent = "Add your first task above and make it a great one.";
    }
  }
  document.querySelector("#empty-add-task").textContent = activeFilter === "today" || activeFilter === "myday"
    ? "Plan a task"
    : "Create a task";
}

function render() {
  const visibleTasks = getVisibleTasks();
  taskList.replaceChildren(...visibleTasks.map(createTaskElement));
  updateViewLabels();
  document.querySelector("#task-loading").hidden = !tasksLoading;
  document.querySelector("#calendar-panel").hidden = activeFilter !== "calendar";
  renderCalendar();
  document.querySelector("#visible-count").textContent = String(visibleTasks.length);
  clearCompletedButton.hidden = activeFilter === "archived" || !tasks.some((task) => task.completed && !task.archived);
  const bulkToolbar = document.querySelector("#bulk-toolbar");
  bulkToolbar.hidden = selectedTaskIds.size === 0;
  document.querySelector("#selected-count").textContent = String(selectedTaskIds.size);
  document.querySelector("#bulk-complete").textContent = selectedTaskIds.size &&
    Array.from(selectedTaskIds).every((id) => tasks.find((task) => task.id === id)?.completed)
    ? "Mark active"
    : "Complete";
  filterButtons.forEach((button) => {
    const selected = button.dataset.filter === activeFilter;
    button.classList.toggle("is-active", selected);
    button.setAttribute("aria-pressed", String(selected));
  });
  updateProgress();
  renderDashboard();
  updateEmptyState(visibleTasks);
}

function renderCalendar() {
  const grid = document.querySelector("#calendar-grid");
  if (!grid) return;
  document.querySelector("#calendar-month-label").textContent = new Intl.DateTimeFormat(undefined, {
    month: "long",
    year: "numeric"
  }).format(calendarMonth);
  const firstDay = new Date(calendarMonth.getFullYear(), calendarMonth.getMonth(), 1);
  const offset = (firstDay.getDay() + 6) % 7;
  const cellCount = Math.ceil((offset + new Date(calendarMonth.getFullYear(), calendarMonth.getMonth() + 1, 0).getDate()) / 7) * 7;
  const cells = [];
  for (let index = 0; index < cellCount; index += 1) {
    const date = new Date(calendarMonth.getFullYear(), calendarMonth.getMonth(), index - offset + 1);
    const key = localDateKey(date);
    const dateButton = document.createElement("button");
    dateButton.type = "button";
    dateButton.className = "calendar-day";
    if (date.getMonth() !== calendarMonth.getMonth()) dateButton.classList.add("is-outside-month");
    if (key === localDateKey(new Date())) dateButton.classList.add("is-today");
    if (key === calendarSelectedDate) dateButton.classList.add("is-selected");
    dateButton.dataset.calendarDate = key;
    dateButton.setAttribute("aria-label", new Intl.DateTimeFormat(undefined, {
      weekday: "long", month: "long", day: "numeric", year: "numeric"
    }).format(date));
    const number = document.createElement("span");
    number.textContent = String(date.getDate());
    dateButton.append(number);
    const count = tasks.filter((task) => !task.archived && task.dueDate === key).length;
    if (count) {
      const marker = document.createElement("small");
      marker.textContent = String(count);
      marker.setAttribute("aria-hidden", "true");
      dateButton.append(marker);
    }
    cells.push(dateButton);
  }
  grid.replaceChildren(...cells);
  document.querySelector("#calendar-selection").textContent =
    `Showing tasks for ${new Intl.DateTimeFormat(undefined, { weekday: "long", month: "long", day: "numeric" }).format(new Date(`${calendarSelectedDate}T12:00:00`))}.`;
}

async function saveTaskWithFeedback(task, successMessage) {
  try {
    await saveTask(task);
    if (successMessage) showToast(successMessage);
    return true;
  } catch (error) {
    console.error("Task save failed:", error);
    showToast(firebaseErrorMessage(error, "sync"));
    return false;
  }
}

taskForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  if (!activeUser) {
    showAuth("login");
    return;
  }
  const text = taskInput.value.trim();
  if (!text) {
    taskInput.focus();
    return;
  }
  const id = crypto.randomUUID();
  const task = {
    id,
    text,
    description: taskDescriptionInput.value.trim(),
    completed: false,
    archived: false,
    priority: taskPriority.value,
    dueDate: taskDue.value,
    dueTime: taskTime.value,
    repeat: taskRepeat.value,
    subtasks: [],
    myDay: activeFilter === "myday",
    order: tasks.reduce((maximum, entry) => Math.max(maximum, entry.order), 0) + 1000,
    completedAt: 0,
    seriesId: id,
    createdAt: Date.now()
  };
  const addButton = taskForm.querySelector(".add-button");
  addButton.disabled = true;
  const saved = await saveTaskWithFeedback(task, "Task added. Keep going!");
  addButton.disabled = false;
  if (saved) {
    taskInput.value = "";
    taskDescriptionInput.value = "";
    taskDue.value = "";
    taskTime.value = "";
    taskPriority.value = "normal";
    taskRepeat.value = "none";
  }
  taskInput.focus();
});

const mobileNavToggle = document.querySelector("#mobile-nav-toggle");
const mobileNavClose = document.querySelector("#mobile-nav-close");
const mobileNavBackdrop = document.querySelector("#mobile-nav-backdrop");
const mainPanel = document.querySelector(".main-panel");
const mobileViewport = window.matchMedia("(max-width: 760px)");

function setMobileNavigationOpen(isOpen, restoreFocus = false) {
  const shouldOpen = isOpen && mobileViewport.matches;
  document.body.classList.toggle("mobile-nav-open", shouldOpen);
  mobileNavToggle.setAttribute("aria-expanded", String(shouldOpen));
  mobileNavBackdrop.hidden = !shouldOpen;
  mainPanel.inert = shouldOpen;

  if (shouldOpen) mobileNavClose.focus();
  else if (restoreFocus && mobileViewport.matches) mobileNavToggle.focus();
}

mobileNavToggle.addEventListener("click", () => setMobileNavigationOpen(true));
mobileNavClose.addEventListener("click", () => setMobileNavigationOpen(false, true));
mobileNavBackdrop.addEventListener("click", () => setMobileNavigationOpen(false, true));
document.addEventListener("keydown", (event) => {
  if (event.key === "Escape" && document.body.classList.contains("mobile-nav-open")) {
    setMobileNavigationOpen(false, true);
  }
});
window.addEventListener("resize", () => {
  if (!mobileViewport.matches) setMobileNavigationOpen(false);
});

filterButtons.forEach((button) => {
  button.addEventListener("click", () => {
    activeFilter = button.dataset.filter;
    selectedTaskIds.clear();
    if (activeFilter === "calendar") taskDue.value = calendarSelectedDate;
    render();
    if (document.body.classList.contains("mobile-nav-open")) {
      setMobileNavigationOpen(false, true);
    }
  });
});

function requestConfirmation(title, description, acceptLabel = "Delete task") {
  document.querySelector("#confirm-title").textContent = title;
  document.querySelector("#confirm-description").textContent = description;
  document.querySelector("#confirm-accept").textContent = acceptLabel;
  document.querySelector("#confirm-backdrop").hidden = false;
  document.querySelector("#confirm-cancel").focus();
  return new Promise((resolve) => {
    confirmationResolver = resolve;
  });
}

function finishConfirmation(accepted) {
  const backdrop = document.querySelector("#confirm-backdrop");
  backdrop.hidden = true;
  if (confirmationResolver) confirmationResolver(accepted);
  confirmationResolver = null;
}

document.querySelector("#confirm-cancel").addEventListener("click", () => finishConfirmation(false));
document.querySelector("#confirm-accept").addEventListener("click", () => finishConfirmation(true));
document.querySelector("#confirm-backdrop").addEventListener("click", (event) => {
  if (event.target === event.currentTarget) finishConfirmation(false);
});
document.addEventListener("keydown", (event) => {
  if (event.key === "Escape" && !document.querySelector("#confirm-backdrop").hidden) finishConfirmation(false);
});

async function deleteTasksWithUndo(targetTasks, message) {
  if (!activeUser || !targetTasks.length) return;
  const userId = activeUser.uid;
  const label = targetTasks.length === 1 ? "this task" : `${targetTasks.length} tasks`;
  const confirmed = await requestConfirmation(
    targetTasks.length === 1 ? "Delete this task?" : `Delete ${targetTasks.length} tasks?`,
    `This will delete ${label}. You can undo this action for 8 seconds.`,
    targetTasks.length === 1 ? "Delete task" : "Delete tasks"
  );
  if (!confirmed || !activeUser || activeUser.uid !== userId) return;

  try {
    for (let offset = 0; offset < targetTasks.length; offset += 450) {
      const batch = writeBatch(db);
      targetTasks.slice(offset, offset + 450).forEach((task) => {
        batch.delete(doc(db, "users", userId, "tasks", task.id));
      });
      await batch.commit();
    }
    if (undoBuffer?.timer) window.clearTimeout(undoBuffer.timer);
    undoBuffer = {
      userId,
      deletedTasks: targetTasks.map((task) => ({ ...task, subtasks: task.subtasks.map((entry) => ({ ...entry })) }))
    };
    undoBuffer.timer = window.setTimeout(() => { undoBuffer = null; }, 8000);
    selectedTaskIds.clear();
    showToast(message, "Undo", () => { void restoreDeletedTasks(); });
  } catch (error) {
    console.error("Task deletion failed:", error);
    showToast(firebaseErrorMessage(error, "sync"));
  }
}

async function restoreDeletedTasks() {
  if (!undoBuffer || !activeUser || undoBuffer.userId !== activeUser.uid) return;
  const deleted = undoBuffer.deletedTasks;
  window.clearTimeout(undoBuffer.timer);
  undoBuffer = null;
  try {
    for (let offset = 0; offset < deleted.length; offset += 450) {
      const batch = writeBatch(db);
      deleted.slice(offset, offset + 450).forEach((task) => {
        batch.set(doc(db, "users", activeUser.uid, "tasks", task.id), taskPayload(task));
      });
      await batch.commit();
    }
    showToast(`${deleted.length === 1 ? "Task" : "Tasks"} restored.`);
  } catch (error) {
    console.error("Undo delete failed:", error);
    showToast(firebaseErrorMessage(error, "sync"));
  }
}

function nextOccurrence(task) {
  const baseKey = task.dueDate || localDateKey(new Date());
  const [year, month, day] = baseKey.split("-").map(Number);
  let nextDate;
  if (task.repeat === "daily") nextDate = new Date(year, month - 1, day + 1);
  else if (task.repeat === "weekly") nextDate = new Date(year, month - 1, day + 7);
  else if (task.repeat === "monthly") {
    const firstOfNextMonth = new Date(year, month, 1);
    const lastDay = new Date(firstOfNextMonth.getFullYear(), firstOfNextMonth.getMonth() + 1, 0).getDate();
    const seriesStart = tasks.find((entry) => entry.id === (task.seriesId || task.id));
    const anchorDay = seriesStart?.dueDate ? Number(seriesStart.dueDate.slice(-2)) : day;
    nextDate = new Date(firstOfNextMonth.getFullYear(), firstOfNextMonth.getMonth(), Math.min(anchorDay, lastDay));
  } else return null;
  const id = crypto.randomUUID();
  return {
    ...task,
    id,
    completed: false,
    archived: false,
    dueDate: localDateKey(nextDate),
    subtasks: task.subtasks.map((subtask) => ({ ...subtask, id: crypto.randomUUID(), completed: false })),
    myDay: false,
    order: tasks.reduce((maximum, entry) => Math.max(maximum, entry.order), 0) + 1000,
    completedAt: 0,
    seriesId: task.seriesId || task.id,
    createdAt: Date.now()
  };
}

function appendNextOccurrence(changes, task) {
  const nextTask = nextOccurrence(task);
  if (!nextTask) return;
  const duplicate = tasks.some((entry) =>
    entry.id !== task.id &&
    entry.seriesId === nextTask.seriesId &&
    entry.dueDate === nextTask.dueDate
  );
  if (!duplicate) changes.push(nextTask);
}

async function commitTaskChanges(changedTasks) {
  if (!activeUser || !db) throw new Error("You need to log in before saving tasks.");
  for (let offset = 0; offset < changedTasks.length; offset += 450) {
    const batch = writeBatch(db);
    changedTasks.slice(offset, offset + 450).forEach((task) => {
      batch.set(doc(db, "users", activeUser.uid, "tasks", task.id), taskPayload(task));
    });
    await batch.commit();
  }
}

async function setTaskCompletion(task, completed) {
  const updated = { ...task, completed, completedAt: completed ? Date.now() : 0 };
  const changes = [updated];
  if (completed && !task.completed && task.repeat !== "none") {
    appendNextOccurrence(changes, task);
  }
  await commitTaskChanges(changes);
  showToast(completed
    ? task.repeat !== "none" ? `Completed. Next ${task.repeat} task is scheduled.` : "Nice work—task completed!"
    : "Task moved back to in progress.");
}

taskList.addEventListener("change", async (event) => {
  const target = event.target instanceof HTMLInputElement ? event.target : null;
  if (!target || !target.dataset.action) return;
  const item = target.closest(".task-item");
  const task = tasks.find((entry) => entry.id === item?.dataset.id);
  if (!task) return;
  if (target.dataset.action === "select") {
    if (target.checked) selectedTaskIds.add(task.id);
    else selectedTaskIds.delete(task.id);
    render();
    return;
  }
  if (target.dataset.action === "subtask-toggle") {
    const updated = {
      ...task,
      subtasks: task.subtasks.map((subtask) => subtask.id === target.dataset.subtaskId
        ? { ...subtask, completed: target.checked }
        : subtask)
    };
    try {
      await saveTask(updated);
    } catch (error) {
      console.error("Subtask update failed:", error);
      showToast(firebaseErrorMessage(error, "sync"));
      render();
    }
  }
});

taskList.addEventListener("click", async (event) => {
  const target = event.target instanceof Element ? event.target : null;
  const button = target && target.closest("button[data-action]");
  if (!button) return;
  const item = button.closest(".task-item");
  const task = tasks.find((entry) => entry.id === item.dataset.id);
  if (!task) return;

  if (button.dataset.action === "toggle") {
    try {
      await setTaskCompletion(task, !task.completed);
    } catch (error) {
      console.error("Task completion update failed:", error);
      showToast(firebaseErrorMessage(error, "sync"));
    }
  } else if (button.dataset.action === "archive" || button.dataset.action === "restore" || button.dataset.action === "plan-day") {
    const updated = { ...task };
    if (button.dataset.action === "archive") updated.archived = true;
    if (button.dataset.action === "restore") {
      updated.archived = false;
      activeFilter = "all";
    }
    if (button.dataset.action === "plan-day") updated.myDay = !task.myDay;
    try {
      await saveTask(updated);
      if (button.dataset.action === "archive") showToast("Task archived. Find it in Archived.");
      if (button.dataset.action === "restore") showToast("Task restored to your list.");
      if (button.dataset.action === "plan-day") showToast(updated.myDay ? "Added to My Day." : "Removed from My Day.");
    } catch (error) {
      console.error("Task update failed:", error);
      showToast(firebaseErrorMessage(error, "sync"));
    }
  } else if (button.dataset.action === "delete") {
    await deleteTasksWithUndo([task], "Task deleted.");
  } else if (button.dataset.action === "edit") {
    openTaskEditor(task);
  }
});

function openTaskEditor(task) {
  editingTaskId = task.id;
  editorSubtasks = task.subtasks.map((subtask) => ({ ...subtask }));
  document.querySelector("#edit-task-title").value = task.text;
  document.querySelector("#edit-task-description").value = task.description;
  document.querySelector("#edit-task-priority").value = task.priority;
  document.querySelector("#edit-task-due").value = task.dueDate;
  document.querySelector("#edit-task-time").value = task.dueTime;
  document.querySelector("#edit-task-repeat").value = task.repeat;
  document.querySelector("#task-editor-error").textContent = "";
  document.querySelector("#task-editor-backdrop").hidden = false;
  renderEditorSubtasks();
  document.querySelector("#edit-task-title").focus();
}

function renderEditorSubtasks() {
  const list = document.querySelector("#editor-subtask-list");
  const count = editorSubtasks.filter((subtask) => subtask.completed).length;
  document.querySelector("#editor-subtask-count").textContent = `${count}/${editorSubtasks.length}`;
  list.replaceChildren(...editorSubtasks.map((subtask) => {
    const item = document.createElement("li");
    const checkbox = document.createElement("input");
    checkbox.type = "checkbox";
    checkbox.checked = subtask.completed;
    checkbox.dataset.editorSubtaskId = subtask.id;
    checkbox.setAttribute("aria-label", `Complete ${subtask.text}`);
    const text = document.createElement("span");
    text.textContent = subtask.text;
    const remove = document.createElement("button");
    remove.type = "button";
    remove.textContent = "×";
    remove.dataset.removeSubtaskId = subtask.id;
    remove.setAttribute("aria-label", `Remove ${subtask.text}`);
    item.append(checkbox, text, remove);
    return item;
  }));
}

document.querySelector("#task-editor-close").addEventListener("click", () => {
  document.querySelector("#task-editor-backdrop").hidden = true;
});
document.querySelector("#task-editor-backdrop").addEventListener("click", (event) => {
  if (event.target === event.currentTarget) event.currentTarget.hidden = true;
});
document.querySelector("#add-subtask-button").addEventListener("click", () => {
  const input = document.querySelector("#new-subtask-input");
  const text = input.value.trim();
  if (!text) return input.focus();
  if (editorSubtasks.length >= 50) {
    document.querySelector("#task-editor-error").textContent = "A task can have up to 50 subtasks.";
    return;
  }
  editorSubtasks.push({ id: crypto.randomUUID(), text, completed: false });
  input.value = "";
  document.querySelector("#task-editor-error").textContent = "";
  renderEditorSubtasks();
  input.focus();
});
document.querySelector("#new-subtask-input").addEventListener("keydown", (event) => {
  if (event.key === "Enter") {
    event.preventDefault();
    document.querySelector("#add-subtask-button").click();
  }
});
document.querySelector("#editor-subtask-list").addEventListener("change", (event) => {
  const input = event.target instanceof HTMLInputElement ? event.target : null;
  if (!input?.dataset.editorSubtaskId) return;
  editorSubtasks = editorSubtasks.map((subtask) => subtask.id === input.dataset.editorSubtaskId
    ? { ...subtask, completed: input.checked }
    : subtask);
  renderEditorSubtasks();
});
document.querySelector("#editor-subtask-list").addEventListener("click", (event) => {
  const button = event.target instanceof Element ? event.target.closest("button[data-remove-subtask-id]") : null;
  if (!button) return;
  editorSubtasks = editorSubtasks.filter((subtask) => subtask.id !== button.dataset.removeSubtaskId);
  renderEditorSubtasks();
});
document.querySelector("#task-editor-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  const task = tasks.find((entry) => entry.id === editingTaskId);
  if (!task) return;
  const text = document.querySelector("#edit-task-title").value.trim();
  if (!text) {
    document.querySelector("#task-editor-error").textContent = "A task name is required.";
    return;
  }
  const updated = {
    ...task,
    text,
    description: document.querySelector("#edit-task-description").value.trim(),
    priority: document.querySelector("#edit-task-priority").value,
    dueDate: document.querySelector("#edit-task-due").value,
    dueTime: document.querySelector("#edit-task-time").value,
    repeat: document.querySelector("#edit-task-repeat").value,
    subtasks: editorSubtasks
  };
  const saveButton = document.querySelector("#task-editor-save");
  saveButton.disabled = true;
  try {
    await saveTask(updated);
    document.querySelector("#task-editor-backdrop").hidden = true;
    showToast("Task updated.");
  } catch (error) {
    console.error("Task edit failed:", error);
    document.querySelector("#task-editor-error").textContent = firebaseErrorMessage(error, "sync");
  } finally {
    saveButton.disabled = false;
  }
});

document.querySelector("#bulk-complete").addEventListener("click", async () => {
  const selectedTasks = tasks.filter((task) => selectedTaskIds.has(task.id) && !task.archived);
  if (!selectedTasks.length) return;
  const markCompleted = !selectedTasks.every((task) => task.completed);
  const changes = [];
  selectedTasks.forEach((task) => {
    changes.push({ ...task, completed: markCompleted, completedAt: markCompleted ? Date.now() : 0 });
    if (markCompleted && !task.completed && task.repeat !== "none") {
      appendNextOccurrence(changes, task);
    }
  });
  try {
    await commitTaskChanges(changes);
    selectedTaskIds.clear();
    showToast(markCompleted ? "Selected tasks completed." : "Selected tasks moved back to in progress.");
  } catch (error) {
    console.error("Bulk completion failed:", error);
    showToast(firebaseErrorMessage(error, "sync"));
  }
});
document.querySelector("#bulk-delete").addEventListener("click", async () => {
  const selectedTasks = tasks.filter((task) => selectedTaskIds.has(task.id) && !task.archived);
  await deleteTasksWithUndo(selectedTasks, `${selectedTasks.length} tasks deleted.`);
});
document.querySelector("#clear-selection").addEventListener("click", () => {
  selectedTaskIds.clear();
  render();
});

clearCompletedButton.addEventListener("click", async () => {
  const completedTasks = tasks.filter((task) => task.completed && !task.archived);
  await deleteTasksWithUndo(completedTasks, `${completedTasks.length} completed ${completedTasks.length === 1 ? "task" : "tasks"} cleared.`);
});

function changeCalendarMonth(offset) {
  calendarMonth = new Date(calendarMonth.getFullYear(), calendarMonth.getMonth() + offset, 1);
  const day = Number(calendarSelectedDate.slice(-2));
  const lastDay = new Date(calendarMonth.getFullYear(), calendarMonth.getMonth() + 1, 0).getDate();
  calendarSelectedDate = localDateKey(new Date(
    calendarMonth.getFullYear(),
    calendarMonth.getMonth(),
    Math.min(day, lastDay)
  ));
  if (activeFilter === "calendar") taskDue.value = calendarSelectedDate;
  render();
}

document.querySelector("#calendar-prev").addEventListener("click", () => {
  changeCalendarMonth(-1);
});
document.querySelector("#calendar-next").addEventListener("click", () => {
  changeCalendarMonth(1);
});
document.querySelector("#calendar-grid").addEventListener("click", (event) => {
  const button = event.target instanceof Element ? event.target.closest("button[data-calendar-date]") : null;
  if (!button) return;
  calendarSelectedDate = button.dataset.calendarDate;
  const [year, month] = calendarSelectedDate.split("-").map(Number);
  calendarMonth = new Date(year, month - 1, 1);
  if (activeFilter === "calendar") taskDue.value = calendarSelectedDate;
  render();
});

taskList.addEventListener("dragstart", (event) => {
  const item = event.target instanceof Element ? event.target.closest(".task-item") : null;
  if (!item || activeFilter !== "all") return;
  dragTaskId = item.dataset.id;
  item.classList.add("is-dragging");
  if (event.dataTransfer) {
    event.dataTransfer.effectAllowed = "move";
    event.dataTransfer.setData("text/plain", dragTaskId);
  }
});
taskList.addEventListener("dragover", (event) => {
  if (dragTaskId) event.preventDefault();
});
taskList.addEventListener("drop", async (event) => {
  event.preventDefault();
  const target = event.target instanceof Element ? event.target.closest(".task-item") : null;
  const targetId = target?.dataset.id;
  if (!dragTaskId || !targetId || dragTaskId === targetId) return;
  const reordered = getVisibleTasks();
  const from = reordered.findIndex((task) => task.id === dragTaskId);
  const to = reordered.findIndex((task) => task.id === targetId);
  if (from < 0 || to < 0) return;
  const [dragged] = reordered.splice(from, 1);
  const insertAt = to + (event.clientY > target.getBoundingClientRect().top + target.offsetHeight / 2 ? 1 : 0);
  reordered.splice(Math.min(insertAt, reordered.length), 0, dragged);
  const changed = reordered.map((task, index) => ({ ...task, order: (index + 1) * 1000 }));
  try {
    await commitTaskChanges(changed);
  } catch (error) {
    console.error("Task ordering failed:", error);
    showToast(firebaseErrorMessage(error, "sync"));
  }
  dragTaskId = null;
  render();
});
taskList.addEventListener("dragend", () => {
  dragTaskId = null;
  taskList.querySelectorAll(".is-dragging").forEach((item) => item.classList.remove("is-dragging"));
});

document.querySelector("#today-label").textContent = new Intl.DateTimeFormat(undefined, {
  weekday: "short",
  month: "short",
  day: "numeric"
}).format(new Date());

try {
  clockUses24Hour = localStorage.getItem(CLOCK_FORMAT_KEY) === "24";
} catch (error) {
  console.warn("Saved clock format could not be loaded:", error);
}
updateLiveClock();
window.setInterval(updateLiveClock, 1000);

document.querySelector("#clock-format-toggle").addEventListener("click", () => {
  clockUses24Hour = !clockUses24Hour;
  updateLiveClock();
  try {
    localStorage.setItem(CLOCK_FORMAT_KEY, clockUses24Hour ? "24" : "12");
  } catch (error) {
    console.error("Clock format preference could not be saved:", error);
    showToast("Clock format changed, but couldn't save your preference.");
  }
});

document.querySelector("#upcoming-preview-list").addEventListener("click", (event) => {
  const button = event.target instanceof Element ? event.target.closest("button[data-task-id]") : null;
  if (!button) return;
  const task = tasks.find((entry) => entry.id === button.dataset.taskId);
  if (task) openTaskEditor(task);
});

const clockPanel = document.querySelector("#clock-panel");
clockPanel.addEventListener("pointermove", (event) => {
  if (event.pointerType === "touch" || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  const bounds = clockPanel.getBoundingClientRect();
  const x = (event.clientX - bounds.left) / bounds.width;
  const y = (event.clientY - bounds.top) / bounds.height;
  clockPanel.style.setProperty("--clock-tilt-x", `${(0.5 - y) * 5}deg`);
  clockPanel.style.setProperty("--clock-tilt-y", `${(x - 0.5) * 5}deg`);
  clockPanel.style.setProperty("--clock-glow-x", `${x * 100}%`);
  clockPanel.style.setProperty("--clock-glow-y", `${y * 100}%`);
});
clockPanel.addEventListener("pointerleave", () => {
  clockPanel.style.removeProperty("--clock-tilt-x");
  clockPanel.style.removeProperty("--clock-tilt-y");
});

function setThemePreference(nextTheme) {
  applyTheme(nextTheme);
  try {
    localStorage.setItem(THEME_KEY, nextTheme);
  } catch (error) {
    console.error("Theme preference could not be saved:", error);
    showToast("Theme changed, but couldn't save your preference.");
  }
}

document.querySelector("#theme-toggle").addEventListener("click", () => {
  setThemePreference(document.documentElement.dataset.theme === "dark" ? "light" : "dark");
});

let savedTheme = "light";
try {
  savedTheme = localStorage.getItem(THEME_KEY) === "dark" ? "dark" : "light";
} catch (error) {
  console.error("Saved theme could not be loaded:", error);
  showToast("Couldn't load your saved theme.");
}
appearancePrefs = loadAppearancePreferences();
applyTheme(savedTheme);
void restoreSavedWallpaper();

const appearanceBackdrop = document.querySelector("#appearance-backdrop");
function closeAppearanceSettings() {
  appearanceBackdrop.hidden = true;
  document.querySelector("#appearance-open").focus();
}
document.querySelector("#appearance-open").addEventListener("click", () => {
  appearanceBackdrop.hidden = false;
  updateAppearanceControls();
  document.querySelector("#appearance-done").focus();
});
document.querySelector("#appearance-close").addEventListener("click", closeAppearanceSettings);
document.querySelector("#appearance-done").addEventListener("click", closeAppearanceSettings);
appearanceBackdrop.addEventListener("click", (event) => {
  if (event.target === appearanceBackdrop) closeAppearanceSettings();
});
document.addEventListener("keydown", (event) => {
  if (event.key === "Escape" && !appearanceBackdrop.hidden) closeAppearanceSettings();
});
document.querySelectorAll(".mode-choice").forEach((button) => {
  button.addEventListener("click", () => setThemePreference(button.dataset.mode));
});
document.querySelector(".accent-picker").addEventListener("click", (event) => {
  const button = event.target instanceof Element ? event.target.closest("button[data-accent]") : null;
  if (!button || !Object.hasOwn(accentPalettes, button.dataset.accent)) return;
  appearancePrefs.accent = button.dataset.accent;
  applyAccent();
  updateAppearanceControls();
  saveAppearancePreferences();
});
document.querySelector(".wallpaper-picker").addEventListener("click", (event) => {
  const button = event.target instanceof Element ? event.target.closest("button[data-wallpaper]") : null;
  if (!button) return;
  const selected = button.dataset.wallpaper;
  if (selected === "custom" && !wallpaperObjectUrl) return;
  appearancePrefs.wallpaper = selected;
  applySelectedWallpaper();
  updateAppearanceControls();
  saveAppearancePreferences();
});
document.querySelector("#wallpaper-upload-button").addEventListener("click", () => {
  document.querySelector("#wallpaper-file").click();
});
document.querySelector("#wallpaper-file").addEventListener("change", async (event) => {
  const input = event.currentTarget;
  const file = input.files?.[0];
  if (!file) return;
  const supportedTypes = ["image/jpeg", "image/png", "image/webp", "image/gif"];
  if (!supportedTypes.includes(file.type)) {
    showToast("Choose a JPG, PNG, WebP, or GIF image.");
    input.value = "";
    return;
  }
  if (file.size > 10 * 1024 * 1024) {
    showToast("Choose an image smaller than 10 MB.");
    input.value = "";
    return;
  }
  const status = document.querySelector("#wallpaper-status");
  status.textContent = "Saving your wallpaper…";
  try {
    await storeWallpaperImage(file);
    if (wallpaperObjectUrl) URL.revokeObjectURL(wallpaperObjectUrl);
    wallpaperObjectUrl = URL.createObjectURL(file);
    appearancePrefs.hasCustomWallpaper = true;
    appearancePrefs.wallpaper = "custom";
    applySelectedWallpaper();
    const preferencesSaved = saveAppearancePreferences();
    updateAppearanceControls();
    showToast(preferencesSaved ? "Your wallpaper is ready." : "Wallpaper preview is active, but its settings couldn't be saved.");
  } catch (error) {
    console.error("Wallpaper upload failed:", error);
    status.textContent = "Could not save this image. Check browser storage and try again.";
    showToast("Couldn't save your wallpaper on this device.");
  } finally {
    input.value = "";
  }
});
document.querySelector("#wallpaper-remove").addEventListener("click", async () => {
  try {
    if (appearancePrefs.hasCustomWallpaper) await removeWallpaperImage();
    if (wallpaperObjectUrl) URL.revokeObjectURL(wallpaperObjectUrl);
    wallpaperObjectUrl = null;
    appearancePrefs.hasCustomWallpaper = false;
    appearancePrefs.wallpaper = "none";
    applySelectedWallpaper();
    const preferencesSaved = saveAppearancePreferences();
    updateAppearanceControls();
    showToast(preferencesSaved ? "Wallpaper removed." : "Wallpaper removed for now, but this change couldn't be saved.");
  } catch (error) {
    console.error("Wallpaper removal failed:", error);
    showToast("Couldn't remove the saved wallpaper.");
  }
});
document.querySelector("#empty-add-task").addEventListener("click", () => {
  taskInput.focus();
  taskInput.scrollIntoView({ behavior: "smooth", block: "center" });
});

document.querySelectorAll("[data-auth-mode]").forEach((button) => {
  button.addEventListener("click", () => showAuth(button.dataset.authMode));
});

document.querySelector("#forgot-password").addEventListener("click", () => {
  showAuth("reset");
  document.querySelector(".auth-tabs").hidden = true;
});

document.querySelector("#auth-back-to-login").addEventListener("click", () => showAuth("login"));

authForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  authError.textContent = "";
  if (!auth) {
    authError.textContent = "Firebase isn't configured yet. Follow the setup guide and add firebase-config.js values.";
    return;
  }
  authSubmit.disabled = true;
  const email = authEmail.value.trim();
  try {
    if (authMode === "signup") {
      const name = authName.value.trim();
      if (!name) {
        authError.textContent = "Please enter your name.";
        return;
      }
      if (authPassword.value.length < 8) {
        authError.textContent = "Use a password with at least 8 characters.";
        return;
      }
      if (authPassword.value !== authConfirmPassword.value) {
        authError.textContent = "The passwords don't match.";
        return;
      }
      const result = await createUserWithEmailAndPassword(auth, email, authPassword.value);
      await updateProfile(result.user, { displayName: name });
      showToast("Account created. You're signed in.");
      authForm.reset();
    } else if (authMode === "reset") {
      await sendPasswordResetEmail(auth, email);
      showResetEmailConfirmation();
    } else {
      await signInWithEmailAndPassword(auth, email, authPassword.value);
      authForm.reset();
      showToast("You're logged in.");
    }
  } catch (error) {
    console.error(`Firebase ${authMode} failed:`, error);
    if (authMode === "reset" && ["auth/user-not-found", "auth/invalid-credential"].includes(error.code)) {
      showResetEmailConfirmation();
    } else {
      authError.textContent = firebaseErrorMessage(error, authMode);
    }
  } finally {
    if (authMode !== "reset" || authSubmit.textContent !== "Email sent") authSubmit.disabled = false;
  }
});

const profileButton = document.querySelector("#profile-button");
profileButton.addEventListener("click", () => {
  if (!activeUser) {
    showAuth("login");
    return;
  }
  profileMenu.hidden = !profileMenu.hidden;
  profileButton.setAttribute("aria-expanded", String(!profileMenu.hidden));
});

document.addEventListener("click", (event) => {
  if (!(event.target instanceof Element) || !event.target.closest(".profile-area")) {
    profileMenu.hidden = true;
    profileButton.setAttribute("aria-expanded", "false");
  }
});

document.querySelector("#account-settings").addEventListener("click", () => {
  if (!activeUser) return;
  profileMenu.hidden = true;
  profileButton.setAttribute("aria-expanded", "false");
  document.querySelector("#account-name").value = activeUser.displayName || "";
  document.querySelector("#account-email").value = activeUser.email || "";
  document.querySelector("#account-error").textContent = "";
  accountBackdrop.hidden = false;
  document.querySelector("#account-name").focus();
});

document.querySelector("#account-close").addEventListener("click", () => {
  accountBackdrop.hidden = true;
});

accountBackdrop.addEventListener("click", (event) => {
  if (event.target === accountBackdrop) accountBackdrop.hidden = true;
});

document.querySelector("#account-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  const nextName = document.querySelector("#account-name").value.trim();
  const accountError = document.querySelector("#account-error");
  if (!nextName) {
    accountError.textContent = "Please enter a display name.";
    return;
  }
  try {
    await updateProfile(activeUser, { displayName: nextName });
    updateProfileDisplayUI();
    accountBackdrop.hidden = true;
    showToast("Workspace profile updated.");
  } catch (error) {
    console.error("Profile update failed:", error);
    accountError.textContent = firebaseErrorMessage(error, "profile");
  }
});

document.querySelector("#logout-button").addEventListener("click", async () => {
  profileMenu.hidden = true;
  profileButton.setAttribute("aria-expanded", "false");
  try {
    await signOut(auth);
  } catch (error) {
    console.error("Sign out failed:", error);
    showToast("Couldn't sign out. Try again.");
  }
});

document.querySelector("#workspace-home").addEventListener("click", () => {
  activeFilter = "all";
  render();
  document.querySelector("#page-title").scrollIntoView({ behavior: "smooth", block: "start" });
});

window.addEventListener("online", () => {
  if (activeUser) setSyncStatus("Synced", "ready");
});
window.addEventListener("offline", () => {
  if (activeUser) setSyncStatus("Offline", "offline");
});

const firebaseConfigured = configureFirebase();
if (firebaseConfigured) {
  setSyncStatus("Connecting", "pending");
  authSubmit.disabled = true;
  setPersistence(auth, browserLocalPersistence)
    .then(() => {
      onAuthStateChanged(auth, (user) => {
        authReady = true;
        authSubmit.disabled = false;
        if (user) {
          activeUser = user;
          updateProfileDisplayUI();
          authBackdrop.hidden = true;
          startTaskSync(user);
        } else {
          activeUser = null;
          stopTaskSync();
          setSyncStatus("Signed out", "offline");
          profileMenu.hidden = true;
          profileButton.setAttribute("aria-expanded", "false");
          showAuth("login");
        }
      });
    })
    .catch((error) => {
      console.error("Firebase auth persistence setup failed:", error);
      authReady = true;
      setSyncStatus("Connection error", "error");
      document.querySelector("#auth-note").textContent =
        "Couldn't connect to Firebase Auth. Check your Firebase project config and network.";
      showAuth("login");
    });
} else {
  authReady = false;
  showAuth("login");
  authSubmit.disabled = true;
}

render();
