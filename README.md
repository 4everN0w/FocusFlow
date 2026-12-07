# FocusFlow v2.0

FocusFlow is a Vite + Supabase task manager with a PWA web build and a Tauri 2 desktop shell.

## Important
- `src/config.js` contains the project's Supabase URL and browser-safe publishable key.
- Never use a Supabase `service_role` key in frontend code.
- The SQL migration in this package is already reported as executed in the user's Supabase project. Do not rerun it unless troubleshooting specifically requires it.
- This source package is not an installer. GitHub Actions builds the web `dist` artifact, Windows installer, and macOS arm64 bundle.
- Build outputs and authentication/deep-link behavior still require real-device testing. macOS builds are unsigned unless signing/notarization secrets are configured.

## Local development
```bash
npm install
npm run dev
```

## Web build
```bash
npm run build
```

## GitHub Actions
Push this project to GitHub. The workflow `.github/workflows/build-installers.yml` runs on pushes to `main` and can be manually started from Actions.
