# React + Vite

This template provides a minimal setup to get React working in Vite with HMR and some ESLint rules.

Currently, two official plugins are available:

- [@vitejs/plugin-react](https://github.com/vitejs/vite-plugin-react/blob/main/packages/plugin-react) uses [Babel](https://babeljs.io/) (or [oxc](https://oxc.rs) when used in [rolldown-vite](https://vite.dev/guide/rolldown)) for Fast Refresh
- [@vitejs/plugin-react-swc](https://github.com/vitejs/vite-plugin-react/blob/main/packages/plugin-react-swc) uses SWC (https://vite.dev/guide/rolldown) for Fast Refresh

## React Compiler

The React Compiler is not enabled on this template because of its impact on build and development performances. To add it, see [this documentation](https://react.dev/learn/react-compiler/installation).

## Expanding the ESLint configuration

If you are developing a production application, we recommend using TypeScript with type-aware lint rules enabled. Check out the [TS template](https://github.com/vitejs/vite/tree/main/packages/create-vite/template-react-ts) for information on how to integrate TypeScript and [`typescript-eslint`](https://typescript-eslint.io) into your project.

## Supabase client configuration

For local development, copy `.env.example` to `.env.local`, set `SUPABASE_URL`
and `SUPABASE_ANON_KEY`, then run `npm run dev`. Local `.env` files are ignored
by Git.

The Supabase client is created in `src/supabaseClient.js`. Set
`SUPABASE_ANON_KEY` to the Supabase Publishable key (`sb_publishable_...`), not
a service-role or secret key. These values are embedded in the browser bundle
and are therefore public.

The app's “Bağlantıyı test et” control checks the project's REST API without
requiring a database table. For local development, set the values in
`.env.local`, then run `npm run dev`. In Netlify, set both variables in the
build environment and trigger a new deploy. A successful build alone does not
confirm a live Supabase connection; use the in-app check after deployment.
Netlify is configured to use Node.js 22 for the build. No database tables are
created by this setup.
