export function isLocalAdministrationDemo() {
  return process.env.NODE_ENV === "development" &&
    (!process.env.SUPABASE_DB_HOST || !process.env.SUPABASE_DB_USER || !process.env.SUPABASE_DB_PASS);
}
