# Daylight Todo

## Run locally

1. Install Node.js 20.19+ (or 22.12+).
2. In this folder, run `npm install`.
3. Configure Firebase as described below.
4. Run `npm run dev` and open the local URL Vite prints.
5. Run `npm run build` to create the deployable site in `dist/`.

Do not open `index.html` directly as a `file://` URL. Firebase modules and auth
redirects require an HTTP(S) origin.

## Firebase setup (required for real accounts, reset email, and cloud sync)

1. Create a Firebase project at [Firebase Console](https://console.firebase.google.com/).
2. Add a Web app in Project settings and copy its web config into
   `firebase-config.js`. Web config values identify the Firebase project; they
   are not server secrets. Never put service-account keys in this frontend.
3. Open **Authentication → Get started** if prompted, then in **Authentication
   → Sign-in method**, enable **Email/Password**.
4. In **Authentication → Settings → Authorized domains**, add the deployed
   website domain. Add both `localhost` and `127.0.0.1` for local development.
5. In **Authentication → Templates**, customize the password-reset email and
   verify its sender/branding. Firebase's secure hosted reset page lets a user
   set a new password from the email link, then return to this app.
6. Create a **Cloud Firestore** database. Publish the contents of
   `firestore.rules` from Firestore → Rules before allowing users to sign in.
   The rules only allow each signed-in user to access their own tasks. If you
   already published an earlier version, publish the updated rules again before
   using the new task fields; older task documents are filled with safe defaults
   in the app and upgraded the next time they are saved.
7. Deploy the production build (`npm run build`, then host `dist/` on an
   HTTPS-enabled static host). Add the final hosting domain to Authorized
   domains. Keep `firebase-config.js` pointed at the intended Firebase project.
   For automatic GitHub Pages deployment, see the section below.

New users are signed in immediately after signup. Firebase remembers a login
on that browser/device; logging in on another device uses the same email and
password. Tasks sync through Firestore. Forgot password emails a Firebase
reset link; the user sets the new password on Firebase's hosted secure page,
then returns to the app and logs in with the new password.

Existing task lists saved by the previous local-only version are imported into
the matching Firebase account on that browser at first login. The old local
demo accounts themselves cannot be converted into Firebase accounts. Register
with Firebase (you can reuse the same email) and set a new password; use
**Forgot password** later if you lose that Firebase password.

## Task features

Tasks support descriptions, date-and-time deadlines, High/Medium/Low priority,
subtasks, daily/weekly/monthly recurrence, My Day planning, archive/restore,
completion, editing, confirmed deletion with an 8-second Undo, bulk selection,
and drag-to-reorder in All tasks. The dashboard includes Today, Upcoming,
Overdue, Completed, a month calendar, and daily/weekly/monthly completion
counts. The overview includes a task-based seven-day activity chart, a live
three-dimensional local clock with pointer tilt and 12/24-hour formatting, and
an editable preview of the next scheduled tasks. Dates and times are entered
and displayed in the device's local time.
Recurring tasks keep the completed occurrence and create the next one when
completed. Browser/email deadline reminders, projects/tags, and Kanban are not
included in this core phase.

## Appearance customization

Open **Customize appearance** in the sidebar for light/dark mode, accent colors,
and built-in wallpaper gradients. You can also upload a JPG, PNG, WebP, or GIF
up to 10 MB. Custom wallpaper files are stored in this browser's IndexedDB and
are not uploaded to Firebase or synced to other devices. Use **Remove wallpaper**
to clear the local image.
On phones, use the menu button to open the slide-in navigation drawer for task
filters, theme controls, appearance settings, and account options.

## GitHub Pages deployment

The GitHub Actions workflow in `.github/workflows/deploy.yml` builds the app
and publishes `dist/` to GitHub Pages whenever changes are pushed to `main`.
Enable **Settings → Pages → Build and deployment → GitHub Actions** if Pages is
not enabled automatically. The workflow configures Vite for the repository's
project-page URL.

For Firebase Authentication to work on the deployed site, add the GitHub Pages
host (`<username>.github.io`) under **Authentication → Settings → Authorized
domains** in Firebase. If a custom domain is used, add that domain instead.

## Play Store note

This repository currently builds a responsive web app. Play Store publishing
also requires an Android app package (for example, a Capacitor Android shell),
an application ID, app icons, privacy policy, signing key, and Play Console
compliance. The web app alone is not an Android release. Use the HTTPS
production domain for the app's auth redirect and Firebase authorized domain.
