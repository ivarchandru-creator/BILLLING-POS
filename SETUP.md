# Project Setup

## Supabase setup

1. **Create the database tables**
   - Open your Supabase project dashboard and go to **SQL Editor**.
   - Copy the SQL script from `SUPABASE_SQL_SCHEMA` in [src/utils/supabaseClient.ts](src/utils/supabaseClient.ts) and run it to create all required tables (`products`, `invoices`, `customers`, `suppliers`, `stock_transactions`, `supplier_transactions`, `shop_settings`) and their Row Level Security policies.

2. **Configure local environment variables**
   - Copy `.env.example` to `.env.local` in the project root.
   - Set `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY` using the values from **Project Settings -> API** in your Supabase dashboard.
   - Restart the local dev server (`npm run dev`) so Vite picks up the new `.env.local` variables.

3. **Configure Vercel & redeploy**
   - Open your project in the **Vercel Dashboard -> Settings -> Environment Variables**.
   - Add `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY` for Production (and Preview/Development if needed).
   - Trigger a **Redeploy** in Vercel so the Vite production build bundles the environment variables.
