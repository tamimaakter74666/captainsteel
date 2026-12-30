# Automated Database Backups

This folder stores daily compressed PostgreSQL backups (`db-backup-YYYY-MM-DD.sql.gz`) created by `.github/workflows/db-backup.yml`.

- Backups run automatically every day at **2:00 AM Bangladesh Time (20:00 UTC)** and can also be triggered manually from **GitHub → Actions → Daily PostgreSQL Backup → Run workflow**.
- Only the **last 30 days** of backup files are kept.
- Keep this repository **Private** at all times because backups contain production records and user emails.

## Setup (One-time)

1. Confirm this GitHub repository is **Private** (**Settings → General → Change visibility**).
2. Go to **Settings → Secrets and variables → Actions → New repository secret**.
3. Create a secret named `DATABASE_URL` with your Neon or Supabase PostgreSQL connection string.
4. Go to **Actions → Daily PostgreSQL Backup → Run workflow** to test your first backup.

## How to Restore to a New Database

If you ever need to move to a new Neon or Supabase account:

1. Create the new PostgreSQL database and copy its connection string (`NEW_DATABASE_URL`).
2. Download the desired `db-backup-YYYY-MM-DD.sql.gz` file from this folder.
3. Run:

```bash
gunzip -c db-backup-YYYY-MM-DD.sql.gz | psql "NEW_DATABASE_URL"
```

4. Update `DATABASE_URL` in both **Netlify Environment variables** and **GitHub Actions Secrets**, then redeploy on Netlify.
